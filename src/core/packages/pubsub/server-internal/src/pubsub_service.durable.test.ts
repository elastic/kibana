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
import type { BroadcastDrainParams } from './durable/broadcast/broadcast_drain';
import type { createEventStore, EventStore, EventToStore } from './durable/event_store';
import { PubSubService } from './pubsub_service';

const mockCreateEventStore = jest.fn<EventStore, Parameters<typeof createEventStore>>();
jest.mock('./durable/event_store', () => ({
  createEventStore: (...args: Parameters<typeof createEventStore>) => mockCreateEventStore(...args),
}));

/** One run of a drain: what the service created it with, and the signal the supervisor gave it. */
type DrainRun = BroadcastDrainParams & { readonly signal: AbortSignal };
const mockRunDrain = jest.fn<Promise<void>, [DrainRun]>();
const mockDrainCreated = jest.fn<void, [BroadcastDrainParams]>();
jest.mock('./durable/broadcast/broadcast_drain', () => ({
  createBroadcastDrain: (params: BroadcastDrainParams) => {
    mockDrainCreated(params);
    return {
      topic: params.topic,
      consumer: params.consumer,
      run: (signal: AbortSignal) => mockRunDrain({ ...params, signal }),
    };
  },
}));

const PLUGIN = 'ordersPlugin';
const BROADCAST = { mode: 'broadcast' } as const;
const START_CHECKPOINT = 5;

type OrdersTopic = Topic<{ total: number }, 'orders'>;
type InvoicesTopic = Topic<{ amount: number }, 'invoices'>;

const elasticsearchClient = elasticsearchClientMock.createElasticsearchClient();
const startDeps = { elasticsearchClient, esCapabilities: { serverless: false } };
const answerCheckpoint = (checkpoint: number | undefined) =>
  elasticsearchClient.fleet.globalCheckpoints.mockResolvedValue({
    global_checkpoints: checkpoint === undefined ? [] : [checkpoint],
    timed_out: false,
  });

const flushDispatch = () => new Promise<void>((resolve) => setImmediate(resolve));

const waitFor = async (condition: () => boolean): Promise<void> => {
  const deadline = Date.now() + 3_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the condition.');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** The topic, consumer and start position of every drain started so far. */
const startedDrains = () =>
  mockRunDrain.mock.calls.map(([{ topic, consumer, from }]) => [topic, consumer, from]);

/** Every service a test creates is stopped after it, so no drain outlives its test. */
const services: PubSubService[] = [];
const createService = () => {
  const service = new PubSubService(mockCoreContext.create());
  services.push(service);
  return service;
};

beforeEach(() => {
  answerCheckpoint(START_CHECKPOINT);
  mockDrainCreated.mockReset();
  mockRunDrain
    .mockReset()
    .mockImplementation(
      ({ signal }) =>
        new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    );
});

afterEach(() => {
  services.splice(0).forEach((service) => service.stop());
});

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
  mockCreateEventStore.mockReset().mockReturnValue(eventStore.store);
  const service = createService();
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
    mockCreateEventStore.mockReset().mockReturnValue(createInMemoryEventStore().store);
    const service = createService();
    const setup = service.setup();
    const topic = defineTopic<OrdersTopic>('orders');
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    setup.registerTopic(PLUGIN, topic, { durable: true });
    setup.subscribe('billingPlugin', topic, { consumer: 'billing', handler: () => {} }, BROADCAST);

    await service.start(startDeps);
    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 2);

    expect(startedDrains()).toEqual([
      ['orders', 'auditPlugin.audit', START_CHECKPOINT],
      ['orders', 'billingPlugin.billing', START_CHECKPOINT],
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
    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 1);
    await flushDispatch();

    expect(startedDrains()).toEqual([['orders', 'auditPlugin.audit', START_CHECKPOINT]]);
  });

  it('ends the drains when Kibana stops', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    await service.start(startDeps);
    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 1);
    const [[{ signal }]] = mockRunDrain.mock.calls;
    expect(signal.aborted).toBe(false);

    service.stop();

    expect(signal.aborted).toBe(true);
  });

  it('runs a crashed drain again, so it resumes where it stopped', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    mockRunDrain.mockRejectedValueOnce(new Error('boom'));

    await service.start(startDeps);
    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 2);

    expect(mockDrainCreated).toHaveBeenCalledTimes(1);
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

  it('reads the start checkpoint at start, but starts the drains only once delivery starts', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);

    await service.start(startDeps);
    await flushDispatch();
    expect(elasticsearchClient.fleet.globalCheckpoints).toHaveBeenCalled();
    expect(mockRunDrain).not.toHaveBeenCalled();

    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 1);
  });

  it('starts the drains at the checkpoint read at start, so events published while plugins start are delivered', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    const { publish } = await service.start(startDeps);
    await flushDispatch();

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    answerCheckpoint(START_CHECKPOINT + 1);
    service.startDelivery();
    await waitFor(() => mockRunDrain.mock.calls.length === 1);

    expect(startedDrains()).toEqual([['orders', 'auditPlugin.audit', START_CHECKPOINT]]);
  });

  it('keeps reading the start checkpoint until a read succeeds', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    answerCheckpoint(undefined);

    await service.start(startDeps);
    service.startDelivery();
    await flushDispatch();
    expect(mockRunDrain).not.toHaveBeenCalled();

    answerCheckpoint(START_CHECKPOINT);
    await waitFor(() => mockRunDrain.mock.calls.length === 1);
    expect(startedDrains()).toEqual([['orders', 'auditPlugin.audit', START_CHECKPOINT]]);
  });

  it('starts no drain when Kibana stops before delivery started', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    await service.start(startDeps);
    await flushDispatch();

    service.stop();
    service.startDelivery();
    await flushDispatch();

    expect(mockRunDrain).not.toHaveBeenCalled();
  });

  it('starts no drain when Kibana stops while the start checkpoint cannot be read', async () => {
    const { service, setup, topic } = createHarness();
    setup.subscribe('auditPlugin', topic, { consumer: 'audit', handler: () => {} }, BROADCAST);
    answerCheckpoint(undefined);
    await service.start(startDeps);
    service.startDelivery();
    await flushDispatch();

    service.stop();
    answerCheckpoint(START_CHECKPOINT);
    await new Promise((resolve) => setTimeout(resolve, 1_200));

    expect(mockRunDrain).not.toHaveBeenCalled();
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
