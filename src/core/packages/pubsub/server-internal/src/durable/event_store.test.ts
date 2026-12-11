/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { EVENTS_CONCRETE_INDEX } from './events_index';
import { createEventStore } from './event_store';

const connectionError = () =>
  new esErrors.ConnectionError('connect ECONNREFUSED', elasticsearchClientMock.createApiResponse());

const alreadyExists = () =>
  new esErrors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode: 400,
      body: { error: { type: 'resource_already_exists_exception' } },
    })
  );

const stateful = { serverless: false };
const serverless = { serverless: true };

/** Serverless rejects these settings for Kibana's indices, and does not report the shard count. */
const SETTINGS_REJECTED_ON_SERVERLESS = ['number_of_shards', 'auto_expand_replicas'];

const settingNotAvailable = (setting: string) =>
  new esErrors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode: 400,
      body: {
        error: {
          type: 'illegal_argument_exception',
          reason: `Settings [index.${setting}] are not available when running in serverless mode`,
        },
      },
    })
  );

const createServerlessClient = ({ indexExists }: { readonly indexExists: boolean }) => {
  const client = elasticsearchClientMock.createElasticsearchClient();
  client.indices.create.mockImplementation(async ({ settings = {} }) => {
    const rejected = SETTINGS_REJECTED_ON_SERVERLESS.find((setting) => setting in settings);
    if (rejected) {
      throw settingNotAvailable(rejected);
    }
    if (indexExists) {
      throw alreadyExists();
    }
    return { acknowledged: true, shards_acknowledged: true, index: EVENTS_CONCRETE_INDEX };
  });
  client.indices.existsAlias.mockResolvedValue(true);
  client.indices.getSettings.mockResolvedValue({
    [EVENTS_CONCRETE_INDEX]: { settings: { index: { hidden: 'true' } } },
  });
  client.indices.getMapping.mockResolvedValue({
    [EVENTS_CONCRETE_INDEX]: { mappings: { _meta: { mapping_version: 1 } } },
  });
  return client;
};

describe('EventStore.append', () => {
  const conflict = () =>
    new esErrors.ResponseError(
      elasticsearchClientMock.createApiResponse({
        statusCode: 409,
        body: { error: { type: 'version_conflict_engine_exception' } },
      })
    );

  const event = (data: unknown, acceptedAt = '2026-12-11T10:00:00.000Z') => ({
    topic: 'orders.created',
    publisher: 'ordersPlugin',
    id: 'order-1',
    acceptedAt,
    serializedData: JSON.stringify(data),
  });

  const createClientWithStoredEvent = (data: unknown, acceptedAt: string) => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.create.mockRejectedValue(conflict());
    client.get.mockResolvedValue({
      _index: EVENTS_CONCRETE_INDEX,
      _id: 'id',
      found: true,
      _source: { accepted_at: acceptedAt, data: JSON.stringify(data) },
    });
    return client;
  };

  it('resolves with the acceptedAt of the stored event when the same data is republished in another key order', async () => {
    const client = createClientWithStoredEvent(
      { order: { total: 10, lines: [{ sku: 'a', qty: 1 }] }, currency: 'EUR' },
      '2026-12-11T09:00:00.000Z'
    );

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(
        event({ currency: 'EUR', order: { lines: [{ qty: 1, sku: 'a' }], total: 10 } })
      )
    ).resolves.toEqual({ acceptedAt: '2026-12-11T09:00:00.000Z' });
  });

  it('resolves with the stored acceptedAt when a write lands in Elasticsearch but times out in Kibana', async () => {
    const client = createClientWithStoredEvent({ total: 10 }, '2026-12-11T09:00:00.000Z');
    client.create
      .mockReset()
      .mockRejectedValueOnce(new esErrors.TimeoutError('Request timed out'))
      .mockRejectedValueOnce(conflict());

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(
        event({ total: 10 }, '2026-12-11T09:00:00.000Z')
      )
    ).resolves.toEqual({ acceptedAt: '2026-12-11T09:00:00.000Z' });
    expect(client.create).toHaveBeenCalledTimes(2);
  });

  it('rejects at once, without retrying, when the write fails with a non-transient error', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.create.mockRejectedValue(
      new esErrors.ResponseError(
        elasticsearchClientMock.createApiResponse({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
        })
      )
    );

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(event({ total: 10 }))
    ).rejects.toThrow();
    expect(client.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a republish of the same id with different data', async () => {
    const client = createClientWithStoredEvent({ lines: [1, 2] }, '2026-12-11T09:00:00.000Z');

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(event({ lines: [2, 1] }))
    ).rejects.toThrow(/with different data/);
  });
});

describe('EventStore.ensureIndex', () => {
  it('creates the index once Elasticsearch recovers from a transient error', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValueOnce(connectionError()).mockResolvedValueOnce({
      acknowledged: true,
      shards_acknowledged: true,
      index: EVENTS_CONCRETE_INDEX,
    });

    await expect(
      createEventStore(client, loggerMock.create(), stateful).ensureIndex()
    ).resolves.toBe(undefined);
    expect(client.indices.create).toHaveBeenCalledTimes(2);
  });

  it('fails at once, without retrying, when the existing index has several primary shards', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValue(alreadyExists());
    client.indices.existsAlias.mockResolvedValue(true);
    client.indices.getSettings.mockResolvedValue({
      [EVENTS_CONCRETE_INDEX]: { settings: { index: { number_of_shards: '2' } } },
    });

    await expect(
      createEventStore(client, loggerMock.create(), stateful).ensureIndex()
    ).rejects.toThrow(/has 2 primary shards/);
    expect(client.indices.create).toHaveBeenCalledTimes(1);
  });

  it('creates the index on serverless, which rejects shard and replica settings', async () => {
    const client = createServerlessClient({ indexExists: false });

    await expect(
      createEventStore(client, loggerMock.create(), serverless).ensureIndex()
    ).resolves.toBe(undefined);
  });

  it('accepts an existing index on serverless, which does not report its shard count', async () => {
    const client = createServerlessClient({ indexExists: true });

    await expect(
      createEventStore(client, loggerMock.create(), serverless).ensureIndex()
    ).resolves.toBe(undefined);
  });

  it('fails at once, without restoring it, when the existing index lost its alias', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValue(alreadyExists());
    client.indices.existsAlias.mockResolvedValue(false);

    await expect(
      createEventStore(client, loggerMock.create(), stateful).ensureIndex()
    ).rejects.toThrow(/exists without its alias/);
    expect(client.indices.create).toHaveBeenCalledTimes(1);
    expect(client.indices.putAlias).not.toHaveBeenCalled();
  });

  it('still fails on serverless when the existing index reports several primary shards', async () => {
    const client = createServerlessClient({ indexExists: true });
    client.indices.getSettings.mockResolvedValue({
      [EVENTS_CONCRETE_INDEX]: { settings: { index: { number_of_shards: '2' } } },
    });

    await expect(
      createEventStore(client, loggerMock.create(), serverless).ensureIndex()
    ).rejects.toThrow(/has 2 primary shards/);
  });
});
