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
import { hashCanonicalJson } from './durable/canonical_json';
import type { EventStore, EventToStore } from './durable/event_store';
import { PubSubService } from './pubsub_service';

const PLUGIN = 'ordersPlugin';

type OrdersTopic = Topic<{ total: number }, 'orders'>;

const startDeps = { elasticsearchClient: elasticsearchClientMock.createElasticsearchClient() };

const flushDispatch = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Same deduplication rules as the Elasticsearch store, kept in memory. */
const createInMemoryEventStore = () => {
  const stored = new Map<string, { acceptedAt: string; hash: string }>();
  let failure: Error | undefined;
  let gate: Promise<void> = Promise.resolve();

  const store: EventStore = {
    ensureIndex: async () => {},
    append: async ({ topic, publisher, id, acceptedAt, serializedData }: EventToStore) => {
      await gate;
      if (failure) {
        throw failure;
      }
      const key = `${topic}\n${publisher}\n${id}`;
      const hash = hashCanonicalJson(serializedData);
      const existing = stored.get(key);
      if (!existing) {
        stored.set(key, { acceptedAt, hash });
        return { acceptedAt };
      }
      if (existing.hash !== hash) {
        throw new Error(`Pubsub event "${id}" was already published with different data.`);
      }
      return { acceptedAt: existing.acceptedAt };
    },
  };

  return {
    store,
    size: () => stored.size,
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
  const createEventStore = jest.fn(() => eventStore.store);
  const service = new PubSubService(mockCoreContext.create(), { createEventStore });
  const setup = service.setup();
  const topic = defineTopic<OrdersTopic>('orders');
  const received: Array<PubSubEvent<{ total: number }>> = [];
  setup.registerTopic(PLUGIN, topic, { durable });
  setup.subscribe('auditPlugin', topic, {
    consumer: 'audit',
    handler: (event) => {
      received.push(event);
    },
  });

  return { eventStore, createEventStore, service, topic, received };
};

describe('PubSubService durable topics', () => {
  it('does not touch Elasticsearch when no durable topic is registered', async () => {
    const { service, createEventStore } = createHarness({ durable: false });

    await service.start(startDeps);

    expect(createEventStore).not.toHaveBeenCalled();
  });

  it('fails to start when the events index can not be prepared', async () => {
    const { service, eventStore } = createHarness();
    eventStore.store.ensureIndex = async () => {
      throw new Error('Index ".kibana_event_bus_events" has 2 primary shards.');
    };

    await expect(service.start(startDeps)).rejects.toThrow('has 2 primary shards');
  });

  it('resolves publish only once the event is stored, then delivers it to same-node consumers', async () => {
    const { service, topic, received, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    const releaseWrite = eventStore.holdWrites();
    let resolved = false;

    const publishing = publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } }).then(
      (result) => {
        resolved = true;
        return result;
      }
    );
    await flushDispatch();
    expect(resolved).toBe(false);
    expect(received).toEqual([]);

    releaseWrite();
    const { acceptedAt } = await publishing;
    await flushDispatch();

    expect(eventStore.size()).toBe(1);
    expect(received).toEqual([
      { id: 'order-1', topic: 'orders', publisher: PLUGIN, acceptedAt, data: { total: 10 } },
    ]);
  });

  it('rejects publish and delivers nothing when the event can not be stored', async () => {
    const { service, topic, received, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    eventStore.failWith(new Error('cluster unavailable'));

    await expect(publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } })).rejects.toThrow(
      'cluster unavailable'
    );
    await flushDispatch();

    expect(received).toEqual([]);
  });

  it('resolves a republished event with its original acceptedAt, and stores it once', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);

    const first = await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    const again = await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });

    expect(again.acceptedAt).toBe(first.acceptedAt);
    expect(eventStore.size()).toBe(1);
  });

  it('rejects an event republished with the same id but different data', async () => {
    const { service, topic } = createHarness();
    const { publish } = await service.start(startDeps);
    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });

    await expect(publish(PLUGIN, topic, { id: 'order-1', data: { total: 11 } })).rejects.toThrow(
      'different data'
    );
  });

  it('stores events of two publishers with the same id separately', async () => {
    const { service, topic, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    await publish('shippingPlugin', topic, { id: 'order-1', data: { total: 99 } });

    expect(eventStore.size()).toBe(2);
  });

  it('still stores an event published while Kibana stops, without delivering it', async () => {
    const { service, topic, received, eventStore } = createHarness();
    const { publish } = await service.start(startDeps);
    service.stop();

    await publish(PLUGIN, topic, { id: 'order-1', data: { total: 10 } });
    await flushDispatch();

    expect(eventStore.size()).toBe(1);
    expect(received).toEqual([]);
  });
});
