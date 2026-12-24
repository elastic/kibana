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
import type { PubSubEvent, Topic } from '@kbn/core-pubsub-server';
import {
  createIO,
  EVENTS_CONCRETE_INDEX,
  EVENTS_INDEX,
  PubSubService,
  readEvents,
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
  /** Kibana nodes, each with its own connection. */
  let nodeA: Client;
  let nodeB: Client;
  let nodeC: Client;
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
    const events: StoredEvent[] = [];
    let after = -1;
    let reads = 0;
    while (after < upTo) {
      const page = await readEvents(nodeB, { topic, after, upTo, size });
      reads += 1;
      page.events.forEach((document) => {
        if (document.type !== 'event') {
          throw new Error(`Unexpected ${document.type} document at ${document.seqNo}.`);
        }
        events.push(document);
      });
      after = page.nextAfter;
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
    nodeC = createNodeClient();
  });

  afterAll(async () => {
    await nodeA?.close();
    await nodeB?.close();
    await nodeC?.close();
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

  /** What a restore or a manual write can leave behind: the strict mappings allow missing fields. */
  const storeDocumentWithoutEventId = () =>
    nodeA.index({
      index: EVENTS_INDEX,
      id: 'without-event-id',
      document: {
        schema_version: 1,
        topic: ordersTopic.name,
        publisher: PLUGIN,
        accepted_at: new Date().toISOString(),
        data: '{}',
      },
    });

  it('returns a document it cannot read in its place, between the events around it', async () => {
    await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
    await storeDocumentWithoutEventId();
    await publish(PLUGIN, ordersTopic, { id: 'order-2', data: { n: 2 } });

    const { events } = await readEvents(nodeB, {
      topic: ordersTopic.name,
      after: -1,
      upTo: await readCheckpoint(),
    });

    expect(events).toEqual([
      expect.objectContaining({ type: 'event', id: 'order-1' }),
      expect.objectContaining({ type: 'unreadable', documentId: 'without-event-id' }),
      expect.objectContaining({ type: 'event', id: 'order-2' }),
    ]);
  });

  it('never returns an event past the checkpoint it is given', async () => {
    for (const n of [1, 2, 3]) {
      await publish(PLUGIN, ordersTopic, { id: `order-${n}`, data: { n } });
    }
    const { events: all } = await readAll(ordersTopic.name, await readCheckpoint(), 10);

    const { events: upToSecond } = await readAll(ordersTopic.name, all[1].seqNo, 10);

    expect(upToSecond.map(({ id }) => id)).toEqual(['order-1', 'order-2']);
  });

  it('reports a missing events index as a retryable failure to the checkpoint and event reads', async () => {
    await nodeA.indices.delete({ index: EVENTS_CONCRETE_INDEX });
    const lifetime = new AbortController();
    const io = createIO({ client: nodeB, signal: lifetime.signal });

    await expect(io.readCheckpoint()).resolves.toEqual({
      type: 'retryable_failure',
      message: expect.stringContaining('index_not_found_exception'),
    });
    await expect(io.readEvents({ topic: ordersTopic.name, after: -1, upTo: 0 })).resolves.toEqual({
      type: 'retryable_failure',
      message: expect.stringContaining('index_not_found_exception'),
    });
  });

  it('fails, without returning events, when upTo is past every position the index issued', async () => {
    await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
    const checkpoint = await readCheckpoint();

    await expect(
      readEvents(nodeB, { topic: ordersTopic.name, after: -1, upTo: checkpoint + 5 })
    ).rejects.toThrow('Cannot wait for unissued seqNo checkpoint');
  });

  it('wakes up a node when another node stores an event', async () => {
    const globalCheckpoints = jest.spyOn(nodeB.fleet, 'globalCheckpoints');
    const lifetime = new AbortController();
    const io = createIO({ client: nodeB, signal: lifetime.signal });
    try {
      const read = await io.readCheckpoint();
      if (read.type !== 'checkpoint') {
        throw new Error(`Unexpected ${read.type}`);
      }
      let settled = false;
      const next = io.waitForCheckpointChange(read.checkpoint).finally(() => {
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
      lifetime.abort();
      globalCheckpoints.mockRestore();
    }
  }, 30_000);

  describe('delivering to the consumers of every node', () => {
    const consumers: PubSubService[] = [];

    /** A node with one consumer of the orders topic, polling once its start resolves. */
    const startConsumerNode = async (
      client: Client,
      handler: (event: PubSubEvent<{ readonly n: number }>) => void | Promise<void>
    ): Promise<PubSubService> => {
      const globalCheckpoints = jest.spyOn(client.fleet, 'globalCheckpoints');
      const service = new PubSubService(mockCoreContext.create());
      consumers.push(service);
      const setup = service.setup();
      setup.registerTopic(PLUGIN, ordersTopic, { durable: true });
      setup.subscribe(
        'auditPlugin',
        ordersTopic,
        { consumer: 'audit', handler },
        { mode: 'broadcast' }
      );
      await service.start({ elasticsearchClient: client, esCapabilities: { serverless: false } });
      service.startDelivery();
      await waitFor(() =>
        globalCheckpoints.mock.calls.some(([params]) => params?.wait_for_advance === true)
      );
      globalCheckpoints.mockRestore();
      return service;
    };

    afterEach(() => {
      consumers.splice(0).forEach((service) => service.stop());
    });

    it('delivers every event published after the node started, in order, on every node', async () => {
      await publish(PLUGIN, ordersTopic, { id: 'before-start', data: { n: 0 } });
      const onB: string[] = [];
      const onC: string[] = [];
      await startConsumerNode(nodeB, ({ id }) => {
        onB.push(id);
      });
      await startConsumerNode(nodeC, ({ id }) => {
        onC.push(id);
      });

      for (const n of [1, 2, 3]) {
        await publish(PLUGIN, ordersTopic, { id: `order-${n}`, data: { n } });
        await publish(PLUGIN, invoicesTopic, { id: `invoice-${n}`, data: { n } });
      }
      await waitFor(() => onB.length === 3 && onC.length === 3);

      expect(onB).toEqual(['order-1', 'order-2', 'order-3']);
      expect(onC).toEqual(['order-1', 'order-2', 'order-3']);
    }, 30_000);

    it('retries a failing handler before moving to the next event', async () => {
      const calls: string[] = [];
      await startConsumerNode(nodeB, ({ id }) => {
        calls.push(id);
        if (id === 'order-1' && calls.length === 1) {
          throw new Error('busy');
        }
      });

      await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
      await publish(PLUGIN, ordersTopic, { id: 'order-2', data: { n: 2 } });
      await waitFor(() => calls.length === 3);

      expect(calls).toEqual(['order-1', 'order-1', 'order-2']);
    }, 30_000);

    it('skips a document it cannot read, and delivers the next events', async () => {
      const received: string[] = [];
      await startConsumerNode(nodeB, ({ id }) => {
        received.push(id);
      });

      await storeDocumentWithoutEventId();
      await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
      await waitFor(() => received.length === 1);

      expect(received).toEqual(['order-1']);
    }, 30_000);

    it('delivers nothing once the node stopped', async () => {
      const received: string[] = [];
      const service = await startConsumerNode(nodeB, ({ id }) => {
        received.push(id);
      });

      service.stop();
      await publish(PLUGIN, ordersTopic, { id: 'order-1', data: { n: 1 } });
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      expect(received).toEqual([]);
    }, 30_000);
  });
});
