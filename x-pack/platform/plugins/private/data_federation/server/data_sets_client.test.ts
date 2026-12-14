/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { TransportResult } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { DataSetsClient } from './data_sets_client';

const createResponseError = (statusCode: number): errors.ResponseError =>
  new errors.ResponseError({
    body: {},
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as TransportResult['meta'],
  });

describe('DataSetsClient', () => {
  describe('exists', () => {
    it('returns true when the data set is found', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.transport.request.mockResolvedValue({});

      await expect(new DataSetsClient(esClient).exists('logs%')).resolves.toBe(true);
      expect(esClient.transport.request).toHaveBeenCalledWith({
        method: 'GET',
        path: '/_query/dataset/logs%25',
      });
    });

    it('returns false when Elasticsearch responds with 404', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.transport.request.mockRejectedValue(createResponseError(404));

      await expect(new DataSetsClient(esClient).exists('logs')).resolves.toBe(false);
    });

    it('rethrows other errors', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const error = createResponseError(403);
      esClient.transport.request.mockRejectedValue(error);

      await expect(new DataSetsClient(esClient).exists('logs')).rejects.toBe(error);
    });
  });
});
