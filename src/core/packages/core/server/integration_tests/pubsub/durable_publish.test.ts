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
  EVENTS_CONCRETE_INDEX,
  EVENTS_INDEX,
  PubSubService,
} from '@kbn/core-pubsub-server-internal';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { kibanaServerTestUser } from '@kbn/test';

type JsonData = null | boolean | number | string | JsonData[] | { [key: string]: JsonData };
type OrdersTopic = Topic<JsonData, 'orders.created'>;

const ordersTopic = defineTopic<OrdersTopic>('orders.created');

interface StoredEventSource {
  schema_version: number;
  topic: string;
  publisher: string;
  event_id: string;
  accepted_at: string;
  data: string;
}

describe('durable pubsub topics on Elasticsearch', () => {
  let esServer: TestElasticsearchUtils;
  let client: Client;

  const startPubSub = async () => {
    const service = new PubSubService(mockCoreContext.create());
    service.setup().registerTopic('ordersPlugin', ordersTopic, { durable: true });
    return service.start({ elasticsearchClient: client, esCapabilities: { serverless: false } });
  };

  const storedEvents = async (): Promise<StoredEventSource[]> => {
    await client.indices.refresh({ index: EVENTS_INDEX });
    const { hits } = await client.search<StoredEventSource>({
      index: EVENTS_INDEX,
      sort: [{ _seq_no: 'asc' }],
      seq_no_primary_term: true,
    });
    return hits.hits.flatMap(({ _source }) => (_source ? [_source] : []));
  };

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (t: number) => jest.setTimeout(t),
      settings: { es: { license: 'basic' } },
    });
    esServer = await startES();
    // Kibana's own client sends this origin, which system indices require.
    client = new Client({
      node: esServer.hosts[0],
      auth: kibanaServerTestUser,
      headers: { 'x-elastic-product-origin': 'kibana' },
    });
  });

  afterEach(async () => {
    await client.indices.delete({ index: EVENTS_CONCRETE_INDEX, ignore_unavailable: true });
  });

  /** An events index as an earlier version, or an operator, could have left it. */
  const createEventsIndex = (settings: Record<string, number>, properties = {}) =>
    client.indices.create({
      index: EVENTS_CONCRETE_INDEX,
      aliases: { [EVENTS_INDEX]: {} },
      settings,
      mappings: { dynamic: 'strict', properties },
    });

  afterAll(async () => {
    await client?.close();
    await esServer?.stop();
  });

  it('creates a single-shard, strict events index behind its alias at start', async () => {
    await startPubSub();

    const settings = await client.indices.getSettings({ index: EVENTS_INDEX });
    const mappings = await client.indices.getMapping({ index: EVENTS_INDEX });
    expect(Object.keys(settings)).toEqual([EVENTS_CONCRETE_INDEX]);
    expect(settings[EVENTS_CONCRETE_INDEX].settings?.index).toEqual(
      expect.objectContaining({ number_of_shards: '1', auto_expand_replicas: '0-1' })
    );
    expect(mappings[EVENTS_CONCRETE_INDEX].mappings.dynamic).toBe('strict');
  });

  it('refuses to start, without restoring it, on an events index that lost its alias', async () => {
    await startPubSub();
    await client.indices.deleteAlias({ index: EVENTS_CONCRETE_INDEX, name: EVENTS_INDEX });

    await expect(startPubSub()).rejects.toThrow(
      `Index "${EVENTS_CONCRETE_INDEX}" exists without its alias "${EVENTS_INDEX}"`
    );
    expect(await client.indices.existsAlias({ name: EVENTS_INDEX })).toBe(false);
  });

  it('rejects publishes, instead of re-creating the index, once the events index is deleted', async () => {
    const { publish } = await startPubSub();
    await client.indices.delete({ index: EVENTS_CONCRETE_INDEX });

    await expect(
      publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } })
    ).rejects.toThrow();
    expect(await client.indices.exists({ index: EVENTS_INDEX })).toBe(false);
  });

  it('starts on several nodes at once, whichever creates the index', async () => {
    await expect(Promise.all([startPubSub(), startPubSub(), startPubSub()])).resolves.toHaveLength(
      3
    );
  });

  it('refuses to start on an events index with several primary shards', async () => {
    await createEventsIndex({ number_of_shards: 2 });

    await expect(startPubSub()).rejects.toThrow(
      `Index "${EVENTS_CONCRETE_INDEX}" has 2 primary shards. Durable pubsub topics need exactly one`
    );
  });

  it('adds new fields to an events index created by an older version', async () => {
    await createEventsIndex({ number_of_shards: 1 }, { topic: { type: 'keyword' } });

    const { publish } = await startPubSub();
    await publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } });

    expect(await storedEvents()).toHaveLength(1);
  });

  it('stores each event with the stored-event contract fields', async () => {
    const { publish } = await startPubSub();

    const { acceptedAt } = await publish('ordersPlugin', ordersTopic, {
      id: 'order-1',
      data: { total: 10 },
    });

    expect(await storedEvents()).toEqual([
      {
        schema_version: 1,
        topic: 'orders.created',
        publisher: 'ordersPlugin',
        event_id: 'order-1',
        accepted_at: acceptedAt,
        data: '{"total":10}',
      },
    ]);
  });

  it('stores every kind of data phase 1 accepts, up to the size limit', async () => {
    const { publish } = await startPubSub();
    const payloads: JsonData[] = [
      { nested: { list: [1, 'two', null] } },
      [1, 2, 3],
      'just a string',
      42,
      null,
      'x'.repeat(256 * 1024 - 2),
    ];

    await Promise.all(
      payloads.map((data, index) =>
        publish('ordersPlugin', ordersTopic, { id: `p-${index}`, data })
      )
    );

    const byId = new Map((await storedEvents()).map((event) => [event.event_id, event.data]));
    payloads.forEach((data, index) => {
      expect(JSON.parse(byId.get(`p-${index}`) ?? 'undefined')).toEqual(data);
    });
  });

  it('stores a republished event once, and resolves with the original acceptedAt', async () => {
    const { publish } = await startPubSub();

    const first = await publish('ordersPlugin', ordersTopic, {
      id: 'order-1',
      data: { total: 10, currency: 'EUR' },
    });
    const again = await publish('ordersPlugin', ordersTopic, {
      id: 'order-1',
      data: { currency: 'EUR', total: 10 },
    });

    expect(again.acceptedAt).toBe(first.acceptedAt);
    expect(await storedEvents()).toHaveLength(1);
  });

  it('stores an event published twice at once a single time, and resolves both with one acceptedAt', async () => {
    const { publish } = await startPubSub();

    const [first, second] = await Promise.all([
      publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } }),
      publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } }),
    ]);

    expect(second.acceptedAt).toBe(first.acceptedAt);
    expect(await storedEvents()).toHaveLength(1);
  });

  it('rejects the same id with different data, and keeps the original event', async () => {
    const { publish } = await startPubSub();
    await publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } });

    await expect(
      publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 11 } })
    ).rejects.toThrow('different data');
    expect((await storedEvents()).map(({ data }) => data)).toEqual(['{"total":10}']);
  });

  it('stores the same id from two publishers as two events', async () => {
    const { publish } = await startPubSub();

    await publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { total: 10 } });
    await publish('shippingPlugin', ordersTopic, { id: 'order-1', data: { total: 99 } });

    expect((await storedEvents()).map(({ publisher }) => publisher)).toEqual([
      'ordersPlugin',
      'shippingPlugin',
    ]);
  });
});
