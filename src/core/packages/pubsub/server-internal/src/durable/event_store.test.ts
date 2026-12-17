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
  client.indices.getSettings.mockResolvedValue({
    [EVENTS_CONCRETE_INDEX]: { settings: { index: { hidden: 'true' } } },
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

  const event = (data: unknown) => ({
    topic: 'orders.created',
    publisher: 'ordersPlugin',
    id: 'order-1',
    acceptedAt: '2026-12-11T10:00:00.000Z',
    serializedData: JSON.stringify(data),
  });

  it('reports a stored event', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(event({ total: 10 }))
    ).resolves.toBe('stored');
  });

  it('leaves the stored event as it is when its id is published again, whatever the data', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.create.mockRejectedValue(conflict());

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(event({ total: 11 }))
    ).resolves.toBe('already_stored');
    expect(client.create).toHaveBeenCalledTimes(1);
  });

  it('reports the event as stored when its write lands in Elasticsearch but times out in Kibana', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.create
      .mockRejectedValueOnce(new esErrors.TimeoutError('Request timed out'))
      .mockRejectedValueOnce(conflict());

    await expect(
      createEventStore(client, loggerMock.create(), stateful).append(event({ total: 10 }))
    ).resolves.toBe('stored');
    expect(client.create).toHaveBeenCalledTimes(2);
  });

  it('does not let the transport retry the write, so that a conflict can be told apart from a retry', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();

    await createEventStore(client, loggerMock.create(), stateful).append(event({ total: 10 }));

    expect(client.create).toHaveBeenCalledWith(expect.anything(), { maxRetries: 0 });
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
    client.indices.getSettings.mockRejectedValue(
      new esErrors.ResponseError(
        elasticsearchClientMock.createApiResponse({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
        })
      )
    );

    await expect(
      createEventStore(client, loggerMock.create(), stateful).ensureIndex()
    ).rejects.toThrow(/exists without its alias/);
    expect(client.indices.create).toHaveBeenCalledTimes(1);
    expect(client.indices.putAlias).not.toHaveBeenCalled();
  });

  it('fails at once when the alias points to another index', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValue(alreadyExists());
    client.indices.getSettings.mockResolvedValue({
      [EVENTS_CONCRETE_INDEX]: { settings: { index: { number_of_shards: '1' } } },
      '.kibana_event_bus_events_2': { settings: { index: { number_of_shards: '1' } } },
    });

    await expect(
      createEventStore(client, loggerMock.create(), stateful).ensureIndex()
    ).rejects.toThrow(/points to \[\.kibana_event_bus_events_1, \.kibana_event_bus_events_2\]/);
    expect(client.indices.create).toHaveBeenCalledTimes(1);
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
