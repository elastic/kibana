/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PubSubEvent } from '@kbn/core-pubsub-server';
import { loggerMock } from '@kbn/logging-mocks';
import { createDurableConsumer } from './durable_consumer';
import {
  CLAIM_LEASE_MS,
  CLAIM_REFRESH_INTERVAL_MS,
  DurableRunner,
  FAILURE_DELAY_MS,
} from './durable_runner';
import type { Claim, Cursor, StoredEvent } from './durable_store';

const TOPIC = 'orders.created';
const CONSUMER = 'billing.invoice';

/** The events, one cursor and one claim in memory, shared by every node like the indices are. */
const createFakeCluster = () => {
  const events: StoredEvent[] = [];
  const checkpointWaiters = new Set<() => void>();
  const pollSignals: AbortSignal[] = [];
  let cursor: Cursor = { position: -1, seqNo: 0, primaryTerm: 1 };
  let claim: Claim | undefined;
  let claimVersion = 0;

  const checkpoint = () => events.length - 1;
  const setClaim = (owner: string, expiresAt: number): Claim => {
    claimVersion += 1;
    claim = { owner, expiresAt, seqNo: claimVersion, primaryTerm: 1 };
    return claim;
  };

  const store = {
    readCheckpoint: async () => checkpoint(),
    waitForCheckpoint: (known: number, _timeout: string, signal?: AbortSignal) =>
      new Promise<number>((resolve) => {
        if (signal) {
          pollSignals.push(signal);
        }
        const check = () => {
          if (checkpoint() > known || signal?.aborted) {
            checkpointWaiters.delete(check);
            resolve(checkpoint());
          }
        };
        checkpointWaiters.add(check);
        signal?.addEventListener('abort', check);
        check();
      }),
    readEvents: async (topic: string, after: number, upTo: number, size: number) =>
      events
        .filter((event) => event.topic === topic && event.seqNo > after && event.seqNo <= upTo)
        .slice(0, size),
    readCursor: async () => cursor,
    saveCursor: async (_topic: string, _consumer: string, read: Cursor, position: number) => {
      if (read.seqNo !== cursor.seqNo) {
        return false;
      }
      cursor = { position, seqNo: cursor.seqNo + 1, primaryTerm: 1 };
      return true;
    },
    readClaim: async () => claim,
    writeClaim: async (
      _topic: string,
      _consumer: string,
      owner: string,
      expiresAt: number,
      previous: Claim | undefined
    ) => (previous?.seqNo === claim?.seqNo ? setClaim(owner, expiresAt) : undefined),
    releaseClaim: async (_topic: string, _consumer: string, released: Claim) => {
      if (released.seqNo === claim?.seqNo) {
        claim = undefined;
      }
    },
  };

  return {
    store,
    pollSignals,
    publish: (...ids: readonly string[]) => {
      ids.forEach((id) => {
        events.push({
          id,
          topic: TOPIC,
          acceptedAt: '2026-12-02T00:00:00.000Z',
          data: {},
          seqNo: events.length,
        });
      });
      checkpointWaiters.forEach((wake) => wake());
    },
    claimOwner: () => claim?.owner,
    /** Another node writing the claim, e.g. before it crashed. */
    setClaim,
  };
};

type FakeCluster = ReturnType<typeof createFakeCluster>;

const startNode = (
  cluster: FakeCluster,
  nodeId: string,
  handle: (event: PubSubEvent<unknown>) => Promise<void> = async () => {}
) => {
  const received: string[] = [];
  const consumer = createDurableConsumer({
    store: cluster.store,
    topic: TOPIC,
    consumer: CONSUMER,
    deliver: async (event) => {
      await handle(event);
      received.push(event.id);
    },
  });
  const runner = new DurableRunner({ nodeId, consumers: [consumer], logger: loggerMock.create() });
  runner.start(cluster.store);
  return { received, stop: () => runner.stop() };
};

/** Lets pending store calls settle without moving the clock past any timer. */
const settle = () => jest.advanceTimersByTimeAsync(0);

describe('DurableRunner', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('delivers an event as soon as the checkpoint advances, without waiting for a refresh', async () => {
    const cluster = createFakeCluster();
    const node = startNode(cluster, 'node-a');
    await settle();

    cluster.publish('evt-1');
    await settle();

    expect(node.received).toEqual(['evt-1']);
    await node.stop();
  });

  it('runs a consumer on only one of two competing nodes', async () => {
    const cluster = createFakeCluster();
    const nodeA = startNode(cluster, 'node-a');
    const nodeB = startNode(cluster, 'node-b');
    await settle();

    for (const id of ['evt-1', 'evt-2', 'evt-3']) {
      cluster.publish(id);
      await jest.advanceTimersByTimeAsync(CLAIM_REFRESH_INTERVAL_MS);
    }

    const [winner, loser] = cluster.claimOwner() === 'node-a' ? [nodeA, nodeB] : [nodeB, nodeA];
    expect(winner.received).toEqual(['evt-1', 'evt-2', 'evt-3']);
    expect(loser.received).toEqual([]);
    await Promise.all([nodeA.stop(), nodeB.stop()]);
  });

  it('takes over a claim once it expires', async () => {
    const cluster = createFakeCluster();
    cluster.setClaim('crashed-node', Date.now() + CLAIM_LEASE_MS);
    const node = startNode(cluster, 'node-b');
    await settle();

    cluster.publish('evt-1');
    await jest.advanceTimersByTimeAsync(CLAIM_LEASE_MS - 1);
    expect(node.received).toEqual([]);

    await jest.advanceTimersByTimeAsync(CLAIM_REFRESH_INTERVAL_MS);
    expect(cluster.claimOwner()).toBe('node-b');
    expect(node.received).toEqual(['evt-1']);
    await node.stop();
  });

  it('hands a released claim over at the next refresh, before the lease would expire', async () => {
    const cluster = createFakeCluster();
    const nodeA = startNode(cluster, 'node-a');
    await settle();
    const nodeB = startNode(cluster, 'node-b');
    await settle();

    await nodeA.stop();
    cluster.publish('evt-1');
    await jest.advanceTimersByTimeAsync(CLAIM_REFRESH_INTERVAL_MS);

    expect(cluster.claimOwner()).toBe('node-b');
    expect(nodeB.received).toEqual(['evt-1']);
    expect(nodeA.received).toEqual([]);
    await nodeB.stop();
  });

  it('stops running a consumer whose claim another node took', async () => {
    const cluster = createFakeCluster();
    const node = startNode(cluster, 'node-a');
    await settle();

    cluster.setClaim('node-b', Date.now() + CLAIM_LEASE_MS * 10);
    await jest.advanceTimersByTimeAsync(CLAIM_REFRESH_INTERVAL_MS);
    cluster.publish('evt-1');
    await jest.advanceTimersByTimeAsync(CLAIM_REFRESH_INTERVAL_MS);

    expect(node.received).toEqual([]);
    await node.stop();
  });

  it('tries a failing event again after a short delay', async () => {
    const cluster = createFakeCluster();
    let failures = 1;
    const node = startNode(cluster, 'node-a', async () => {
      if (failures-- > 0) {
        throw new Error('downstream unavailable');
      }
    });
    await settle();

    cluster.publish('evt-1');
    await settle();
    expect(node.received).toEqual([]);

    await jest.advanceTimersByTimeAsync(FAILURE_DELAY_MS);
    expect(node.received).toEqual(['evt-1']);
    await node.stop();
  });

  it('aborts the long poll on stop and runs nothing afterwards', async () => {
    const cluster = createFakeCluster();
    const node = startNode(cluster, 'node-a');
    await settle();
    expect(cluster.pollSignals.map(({ aborted }) => aborted)).toEqual([false]);

    await node.stop();
    cluster.publish('evt-1');
    await jest.advanceTimersByTimeAsync(CLAIM_LEASE_MS * 2);

    expect(cluster.pollSignals.map(({ aborted }) => aborted)).toEqual([true]);
    expect(cluster.claimOwner()).toBeUndefined();
    expect(node.received).toEqual([]);
  });
});
