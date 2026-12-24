/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mockCoreContext } from '@kbn/core-base-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { defineTopic } from '@kbn/core-pubsub-server';
import type { PubSubEvent, Topic } from '@kbn/core-pubsub-server';
import type { RunBroadcastParams } from './durable/broadcast/run_broadcast';
import type { createEventStore, EventStore, EventToStore } from './durable/event_store';
import { PubSubService } from './pubsub_service';

const mockCreateEventStore = jest.fn<EventStore, Parameters<typeof createEventStore>>();
jest.mock('./durable/event_store', () => ({
  createEventStore: (...args: Parameters<typeof createEventStore>) => mockCreateEventStore(...args),
}));

const mockRunBroadcast = jest.fn<Promise<void>, [RunBroadcastParams]>();
jest.mock('./durable/broadcast/run_broadcast', () => ({
  runBroadcast: (params: RunBroadcastParams) => mockRunBroadcast(params),
}));

const PLUGIN = 'ordersPlugin';
const BROADCAST = { mode: 'broadcast' } as const;

type OrdersTopic = Topic<{ total: number }, 'orders'>;
type InvoicesTopic = Topic<{ amount: number }, 'invoices'>;

const startDeps = {
  elasticsearchClient: elasticsearchClientMock.createElasticsearchClient(),
  esCapabilities: { serverless: false },
};

const flushDispatch = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Keeps the first event per `(topic, publisher, id)`, like the Elasticsearch store. */
const createInMemoryEventStore = () => {
  const stored = new Map<string, string>();
  let failure: Error | undefined;
  let gate: Promise<void> = Promise.resolve();

  const store: EventStore = {
    ensureIndex: async () => {},
    append: async ({ topic, publisher, id, serializedData }: EventToStore): Promise<void> => {
      await gate;
      if (failure) {
        throw failure;
      }
      const key = `${topic}\n${publisher}\n${id}`;
      if (!stored.has(key)) {
        stored.set(key, serializedData);
      }
    },
  };

  return {
    store,
    size: () => stored.size,
    dataOf: (topic: string, publisher: string, id: string) =>
      stored.get(`${topic}\n${publisher}\n${id}`),
    failWith: (error: Error) => {
      failure = error;
    },
    holdWrites: () => {
      let release: () => void = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
};

const createHarness = ({ durable = true }: { durable?: boolean } = {}) => {
  const eventStore = createInMemoryEventStore();
  mockRunBroadcast.mockReset().mockResolvedValue(undefined);
  mockCreateEventStore.mockReset().mockReturnValue(eventStore.store);
  const service = new PubSubService(mockCoreContext.create());
  const setup = service.setup();
  const topic = defineTopic<OrdersTopic>('orders');
  setup.registerTopic(PLUGIN, topic, { durable });

  return { eventStore, service, setup, topic };
};

describe('PubSubService durable topics', () => {
  it('does not touch Elasticsearch when no durable topic is registered', async () => {
    const { service } = createHarness({ durable: false });

    await service.start(startDeps);

    expect(mockCreateEventStore).not.toHaveBeenCalled();
  });

  it('fails to start when the events index can not be prepared', async () => {
    const { service, eventStore } = createHarness();
    eventStore.store.ensureIndex = async () => {
      throw new Error('Index ".kibana_event_bus_events" has 2 primary shards.');
    };

    await expect(service.start(startDeps)).rejects.toThrow('has 2 primary shards');
  });

  it('starts one drain per consumer of a durable topic, in whatever order they registered', async () => {
    mockRunBroadcast.mockReset().mockResolvedValue(undefined);
    mockCreateEventStore.mockReset().mockReturnValue(createInMemoryEventStore().store);
    const service = new PubSubService(mockCoreContext.create());
    const setup = service.setup();
    const topic = defineTopic<OrdersTopic>('orders');
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    setup.registerTopic(PLUGIN, topic, { durable: true });
    setup.subscribe('billingPlugin', topic, { consumer: 'billing', handler: () => {} }, BROADCAST);

    await service.start(startDeps);

    expect(
      mockRunBroadcast.mock.calls.map(([{ topic: name, consumer }]) => [name, consumer])
    ).toEqual([
      ['orders', 'auditPlugin.audit'],
      ['orders', 'billingPlugin.billing'],
    ]);
  });

  it('starts no drain for a broadcast consumer of a topic no plugin registered', async () => {
    const { service, setup, topic } = createHarness();
    const unregistered = defineTopic<Topic<{ total: number }, 'refunds'>>('refunds');
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    setup.subscribe(
      'auditPlugin',
      unregistered,
      { consumer: 'refunds', handler: () => {} },
      BROADCAST
    );

    await service.start(startDeps);

    expect(
      mockRunBroadcast.mock.calls.map(([{ topic: name, consumer }]) => [name, consumer])
    ).toEqual([['orders', 'auditPlugin.audit']]);
  });

  it('ends the drains when Kibana stops', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    await service.start(startDeps);
    const [[{ signal }]] = mockRunBroadcast.mock.calls;
    expect(signal.aborted).toBe(false);

    service.stop();

    expect(signal.aborted).toBe(true);
  });

  it('fails to start when a consumer of a durable topic does not choose broadcast', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} });

    await expect(service.start(startDeps)).rejects.toThrow(
      'Pubsub subscriptions are invalid: "auditPlugin.audit" on durable topic "orders" needs mode "broadcast".'
    );
    expect(mockCreateEventStore).not.toHaveBeenCalled();
  });

  it('fails to start when a consumer of a topic that is not durable chooses broadcast', async () => {
    const { service, setup, topic } = createHarness({ durable: false });
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);

    await expect(service.start(startDeps)).rejects.toThrow(
      '"auditPlugin.audit" on topic "orders" uses mode "broadcast", which needs a durable topic'
    );
  });

  it('does not deliver events of a durable topic in memory', async () => {
    const { service, setup, topic } = createHarness();
    const received: string[] = [];
    setup.subscribe(
      'auditPlugin',
      topic,
      {
        consumer: 'audit',
        handler: ({ id }) => {
          received.push(id);
        },
      },
      BROADCAST
    );
    const { publish } = await service.start(startDeps);
    service.startDelivery();

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    await flushDispatch();

    expect(received).toEqual([]);
  });

  it('still delivers in memory the topics that are not durable, next to durable ones', async () => {
    const { service, setup } = createHarness();
    const invoices = defineTopic<InvoicesTopic>('invoices');
    const received: Array<PubSubEvent<{ amount: number }>> = [];
    setup.registerTopic('billingPlugin', invoices);
    setup.subscribe('auditPlugin', invoices, {
      consumer: 'audit',
      handler: (event) => {
        received.push(event);
      },
    });
    const { publish } = await service.start(startDeps);
    service.startDelivery();

    await publish('billingPlugin', invoices, { id: 'invoice-1', data: { amount: 5 } });
    await flushDispatch();

    expect(received.map(({ data }) => data)).toEqual([{ amount: 5 }]);
  });

  it('lets the drains deliver only once delivery starts', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    await service.start(startDeps);
    const [[{ ready }]] = mockRunBroadcast.mock.calls;
    let delivering = false;
    void ready.then(() => {
      delivering = true;
    });

    await flushDispatch();
    expect(delivering).toBe(false);

    service.startDelivery();
    await expect(ready).resolves.toBeUndefined();
  });

  it('never lets the drains deliver when Kibana stops before delivery started', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    await service.start(startDeps);
    const [[{ ready }]] = mockRunBroadcast.mock.calls;

    service.stop();
    service.startDelivery();

    await expect(ready).rejects.toThrow('Pubsub stopped before delivery started.');
  });

  it('resolves publish only once the event is stored', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    const releaseWrite = eventStore.holdWrites();
    let resolved = false;

    const publishing = publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } }).then(() => {
      resolved = true;
    });
    await flushDispatch();
    expect(resolved).toBe(false);

    releaseWrite();
    await publishing;

    expect(eventStore.dataOf('orders', PLUGIN, 'order-1')).toBe('{"total":10}');
  });

  it('rejects publish when the event can not be stored', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    eventStore.failWith(new Error('cluster unavailable'));

    await expect(publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } })).rejects.toThrow(
      'cluster unavailable'
    );
  });

  it('resolves a republished event as a no-op, keeping the event stored first', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    await expect(
      publish(PLUGIN, topic, { id: 'order-1', data: { total: 11 } })
    ).resolves.toBeUndefined();

    expect(eventStore.size()).toBe(1);
    expect(eventStore.dataOf('orders', PLUGIN, 'order-1')).toBe('{"total":10}');
  });

  it('passes the publishing plugin to the store, so publishers do not share ids', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    await publish('shippingPlugin', topic, { id: 'order-1', data: { total: 99 } });

    expect(eventStore.size()).toBe(2);
  });

  it('still stores an event published while Kibana stops', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    service.stop();

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });

    expect(eventStore.size()).toBe(1);
  });
});
