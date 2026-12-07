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

describe('EventStore.ensureIndex', () => {
  it('creates the index once Elasticsearch recovers from a transient error', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValueOnce(connectionError()).mockResolvedValueOnce({
      acknowledged: true,
      shards_acknowledged: true,
      index: EVENTS_CONCRETE_INDEX,
    });

    await expect(createEventStore(client, loggerMock.create()).ensureIndex()).resolves.toBe(
      undefined
    );
    expect(client.indices.create).toHaveBeenCalledTimes(2);
  });

  it('fails at once, without retrying, when the existing index has several primary shards', async () => {
    const client = elasticsearchClientMock.createElasticsearchClient();
    client.indices.create.mockRejectedValue(alreadyExists());
    client.indices.existsAlias.mockResolvedValue(true);
    client.indices.getSettings.mockResolvedValue({
      [EVENTS_CONCRETE_INDEX]: { settings: { index: { number_of_shards: '2' } } },
    });

    await expect(createEventStore(client, loggerMock.create()).ensureIndex()).rejects.toThrow(
      /has 2 primary shards/
    );
    expect(client.indices.create).toHaveBeenCalledTimes(1);
  });
});
