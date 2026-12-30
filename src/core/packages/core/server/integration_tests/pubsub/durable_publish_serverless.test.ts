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
import { EVENTS_INDEX, PubSubService } from '@kbn/core-pubsub-server-internal';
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

  it('delivers a stored event to a consumer of the topic', async () => {
    const received: string[] = [];
    const service = new PubSubService(mockCoreContext.create());
    const setup = service.setup();
    setup.registerTopic('ordersPlugin', ordersTopic, { durable: true });
    setup.subscribe(
      'auditPlugin',
      ordersTopic,
      {
        consumer: 'audit',
        handler: ({ id }) => {
          received.push(id);
        },
      },
      { mode: 'broadcast' }
    );
    const client = serverlessKibana.coreStart.elasticsearch.client.asInternalUser;
    const globalCheckpoints = jest.spyOn(client.fleet, 'globalCheckpoints');
    try {
      const { publish } = await service.start({
        elasticsearchClient: client,
        esCapabilities: serverlessKibana.coreStart.elasticsearch.getCapabilities(),
      });
      service.startDelivery();
      // The consumer starts at the checkpoint it first reads: wait until it is polling.
      while (!globalCheckpoints.mock.calls.some(([params]) => params?.wait_for_advance === true)) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      await publish('ordersPlugin', ordersTopic, { id: 'order-2', data: { amount: 5 } });
      while (received.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      expect(received).toEqual(['order-2']);
    } finally {
      globalCheckpoints.mockRestore();
      service.stop();
    }
  }, 30_000);
});
