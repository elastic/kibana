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
