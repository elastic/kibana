/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Client } from '@elastic/elasticsearch';
import { mockCoreContext } from '@kbn/core-base-server-mocks';
import { defineTopic } from '@kbn/core-pubsub-server';
import type { Topic } from '@kbn/core-pubsub-server';
import {
  createCheckpointActions,
  createEventReader,
  EVENTS_CONCRETE_INDEX,
  EVENTS_INDEX,
  PubSubService,
  type InternalPubSubStart,
  type StoredEvent,
} from '@kbn/core-pubsub-server-internal';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { kibanaServerTestUser } from '@kbn/test';

type OrdersTopic = Topic<{ readonly n: number }, 'orders.created'>;
type InvoicesTopic = Topic<{ readonly n: number }, 'invoices.created'>;

const ordersTopic = defineTopic<OrdersTopic>('orders.created');
const invoicesTopic = defineTopic<InvoicesTopic>('invoices.created');

const PLUGIN = 'ordersPlugin';

describe('reading durable events from Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  /** Two Kibana nodes, each with its own connection. */
  let nodeA: Client;
  let nodeB: Client;
  let pubsub: PubSubService;
  let publish: InternalPubSubStart['publish'];

  const createNodeClient = () =>
    new Client({
      node: esServer.hosts[0],
      auth: kibanaServerTestUser,
      headers: { 'x-elastic-product-origin': 'kibana' },
    });

  const waitFor = async (condition: () => boolean, timeoutMs = 5_000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error('Timed out waiting for the condition.');
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  const readCheckpoint = async (): Promise<number> => {
    const {
      global_checkpoints: [checkpoint],
    } = await nodeB.fleet.globalCheckpoints({ index: EVENTS_INDEX, wait_for_advance: false });
    return checkpoint;
  };

  /** Reads every page of a topic up to `upTo`, the way a consumer would. */
  const readAll = async (
    topic: string,
    upTo: number,
    size: number
  ): Promise<{ readonly events: StoredEvent[]; readonly reads: number }> => {
    const reader = createEventReader(nodeB);
    const events: StoredEvent[] = [];
    let after = -1;
    let reads = 0;
    while (after < upTo) {
      const result = await reader.read({ topic, after, upTo, size })();
      reads += 1;
      if (result.type !== 'events') {
        throw new Error(`Unexpected ${result.type}`);
      }
      events.push(...result.events);
      after = result.nextAfter;
    }
    return { events, reads };
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (t: number) => jest.setTimeout(t),
      settings: { es: { license: 'basic' } },
    });
    esServer = await startES();
    nodeA = createNodeClient();
    nodeB = createNodeClient();
  });

  afterAll(async () => {
    await nodeA?.close();
    await nodeB?.close();
    await esServer?.stop();
  });

  beforeEach(async () => {
    await nodeA.indices.delete({ index: EVENTS_CONCRETE_INDEX, ignore_unavailable: true });
    pubsub = new PubSubService(mockCoreContext.create());
    const setup = pubsub.setup();
    setup.registerTopic(PLUGIN, ordersTopic, { durable: true });
    setup.registerTopic(PLUGIN, invoicesTopic, { durable: true });
    ({ publish } = await pubsub.start({
      elasticsearchClient: nodeA,
      esCapabilities: { serverless: false },
    }));
  });

  afterEach(() => {
    pubsub.stop();
  });

  it('reads every event of a topic in order, across pages, without a refresh', async () => {
    for (const n of [1, 2, 3, 4, 5]) {
      await publish(PLUGIN, ordersTopic, { id: `order-${n}`, data: { n } });
      await publish(PLUGIN, invoicesTopic, { id: `invoice-${n}`, data: { n } });
    }

    const { events, reads } = await readAll(ordersTopic.name, await readCheckpoint(), 2);

    expect(reads).toBe(3);
    expect(events.map(({ id }) => id)).toEqual([
      'order-1',
      'order-2',
      'order-3',
      'order-4',
      'order-5',
    ]);
    expect(events.map(({ topic }) => topic)).toEqual(Array(5).fill(ordersTopic.name));
    expect(events.map(({ seqNo }) => seqNo)).toEqual(
      [...events.map(({ seqNo }) => seqNo)].sort((a, b) => a - b)
    );
    expect(events[0]).toEqual(
      expect.objectContaining({ publisher: PLUGIN, serializedData: JSON.stringify({ n: 1 }) })
    );
  });

  it('never returns an event past the checkpoint it is given', async () => {
    for (const n of [1, 2, 3]) {
      await publish(PLUGIN, ordersTopic, { id: `order-${n}`, data: { n } });
    }
    const { events: all } = await readAll(ordersTopic.name, await readCheckpoint(), 10);

    const { events: upToSecond } = await readAll(ordersTopic.name, all[1].seqNo, 10);

    expect(upToSecond.map(({ id }) => id)).toEqual(['order-1', 'order-2']);
  });

  it('reports a missing events index to both the checkpoint read and the event read', async () => {
    await nodeA.indices.delete({ index: EVENTS_CONCRETE_INDEX });

    await expect(createCheckpointActions(nodeB).readCheckpoint()).resolves.toEqual({
      type: 'index_not_found',
    });
    await expect(
      createEventReader(nodeB).read({ topic: ordersTopic.name, after: -1, upTo: 0 })()
    ).resolves.toEqual({ type: 'index_not_found' });
  });

  it('fails, without returning events, when upTo is past every position the index issued', async () => {
    await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
    const checkpoint = await readCheckpoint();

    await expect(
      createEventReader(nodeB).read({ topic: ordersTopic.name, after: -1, upTo: checkpoint + 5 })()
    ).rejects.toThrow('Cannot wait for unissued seqNo checkpoint');
  });

  it('wakes up a node when another node stores an event', async () => {
    const globalCheckpoints = jest.spyOn(nodeB.fleet, 'globalCheckpoints');
    const checkpoints = createCheckpointActions(nodeB);
    const machine = new AbortController();
    try {
      const read = await checkpoints.readCheckpoint(machine.signal);
      if (read.type !== 'checkpoint') {
        throw new Error(`Unexpected ${read.type}`);
      }
      let settled = false;
      const next = checkpoints
        .waitForChange(read.checkpoint)(machine.signal)
        .finally(() => {
          settled = true;
        });
      await waitFor(() =>
        globalCheckpoints.mock.calls.some(([params]) => params?.wait_for_advance === true)
      );
      // Elasticsearch is holding the poll, not answering one that started late.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      expect(settled).toBe(false);

      await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });

      const change = await next;
      expect(change.type === 'changed' && change.checkpoint > read.checkpoint).toBe(true);
    } finally {
      machine.abort();
      globalCheckpoints.mockRestore();
    }
  }, 30_000);
});
