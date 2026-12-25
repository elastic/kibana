/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/public/mocks';

import { nextTick } from '@kbn/test-jest-helpers';

import { fetchStreamingSyncJob } from './fetch_streaming_sync_job_api_logic';

describe('FetchStreamingSyncJobApiLogic', () => {
  const http = httpServiceMock.createSetupContract();

  it('requests the streaming job of the connector', async () => {
    const response = { syncJob: { id: 'connector/1-streaming' } };
    http.get.mockResolvedValue(response);

    const result = fetchStreamingSyncJob({ connectorId: 'connector/1', http });
    await nextTick();

    expect(http.get).toHaveBeenCalledWith(
      '/internal/content_connectors/connectors/connector%2F1/streaming_sync_job'
    );
    await expect(result).resolves.toEqual(response);
  });
});
