/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client } from '@elastic/elasticsearch';
import { mockCoreContext } from '@kbn/core-base-server-mocks';
import { defineTopic } from '@kbn/core-pubsub-server';
import type { Topic } from '@kbn/core-pubsub-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  createCheckpointWatcher,
  createEventReader,
  EVENTS_INDEX,
  PubSubService,
  readGlobalCheckpoint,
} from '@kbn/core-pubsub-server-internal';
import type {
  TestServerlessESUtils,
  TestServerlessKibanaUtils,
} from '@kbn/core-test-helpers-kbn-server';
import { createTestServerlessInstances } from '@kbn/core-test-helpers-kbn-server';

type OrdersTopic = Topic<{ readonly amount: number }, 'orders.created'>;

const ordersTopic = defineTopic<OrdersTopic>('orders.created');

describe('durable pubsub topics on serverless Elasticsearch', () => {
  let serverlessES: TestServerlessESUtils;
  let serverlessKibana: TestServerlessKibanaUtils;
  let superuserClient: Client;

  beforeAll(async () => {
    const { startES, startKibana } = createTestServerlessInstances({
      adjustTimeout: jest.setTimeout,
    });
    serverlessES = await startES();
    serverlessKibana = await startKibana();
    superuserClient = serverlessES.getClient();
  });

  afterAll(async () => {
    await serverlessKibana?.stop();
    await serverlessES?.stop();
  });

  it('creates a single-shard events index with Kibana credentials, and stores published events', async () => {
    const service = new PubSubService(mockCoreContext.create());
    service.setup().registerTopic('ordersPlugin', ordersTopic, { durable: true });
    const { publish } = await service.start({
      elasticsearchClient: serverlessKibana.coreStart.elasticsearch.client.asInternalUser,
      esCapabilities: serverlessKibana.coreStart.elasticsearch.getCapabilities(),
    });

    await publish('ordersPlugin', ordersTopic, { id: 'order-1', data: { amount: 3 } });

    const settings = Object.values(
      await superuserClient.indices.getSettings({ index: EVENTS_INDEX })
    ).map(({ settings: indexSettings }) => indexSettings?.index?.number_of_shards);
    expect(settings).toEqual(['1']);

    await superuserClient.indices.refresh({ index: EVENTS_INDEX });
    const { hits } = await superuserClient.search({ index: EVENTS_INDEX });
    expect(hits.hits.map(({ _source }) => _source)).toEqual([
      expect.objectContaining({ topic: 'orders.created', event_id: 'order-1' }),
    ]);

    service.stop();
  });

  it('reads stored events up to the checkpoint, and sees the checkpoint advance', async () => {
    const client = serverlessKibana.coreStart.elasticsearch.client.asInternalUser;
    const service = new PubSubService(mockCoreContext.create());
    service.setup().registerTopic('ordersPlugin', ordersTopic, { durable: true });
    const { publish } = await service.start({
      elasticsearchClient: client,
      esCapabilities: serverlessKibana.coreStart.elasticsearch.getCapabilities(),
    });
    const watcher = createCheckpointWatcher({
      client,
      logger: loggingSystemMock.createLogger(),
      backupIntervalMs: 60_000,
    });
    const seen: number[] = [];
    const subscription = watcher.checkpoint$.subscribe((checkpoint) => seen.push(checkpoint));
    try {
      while (seen.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      await publish('ordersPlugin', ordersTopic, { id: 'order-2', data: { amount: 5 } });
      const upTo = await readGlobalCheckpoint(client);
      const result = await createEventReader(client).read({
        topic: ordersTopic.name,
        after: seen[0],
        upTo,
      });

      expect(result).toEqual({
        type: 'events',
        events: [expect.objectContaining({ id: 'order-2', topic: 'orders.created' })],
      });
      while (seen.length < 2) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(seen[1]).toBeGreaterThan(seen[0]);
    } finally {
      subscription.unsubscribe();
      watcher.stop();
      service.stop();
    }
  }, 30_000);
});
