/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core/server';

import { fetchStreamingSyncJob } from './fetch_streaming_sync_job';

describe('fetchStreamingSyncJob', () => {
  const mockClient = { transport: { request: jest.fn() } };
  const client = mockClient as unknown as ElasticsearchClient;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches the job by its fixed id through the sync job API', async () => {
    const job = { id: 'connectorId-streaming', job_type: 'streaming' };
    mockClient.transport.request.mockResolvedValue(job);

    await expect(fetchStreamingSyncJob(client, 'connectorId')).resolves.toEqual(job);
    expect(mockClient.transport.request).toHaveBeenCalledWith({
      method: 'GET',
      path: '/_connector/_sync_job/connectorId-streaming',
    });
  });

  it('returns undefined when the connector has no streaming job', async () => {
    mockClient.transport.request.mockRejectedValue({ meta: { statusCode: 404 } });

    await expect(fetchStreamingSyncJob(client, 'connectorId')).resolves.toBeUndefined();
  });

  it('throws other errors', async () => {
    const error = { meta: { statusCode: 403 } };
    mockClient.transport.request.mockRejectedValue(error);

    await expect(fetchStreamingSyncJob(client, 'connectorId')).rejects.toEqual(error);
  });
});
