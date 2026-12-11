/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { IllegalArgumentError } from '../../errors';
import { createESQLCustomIndicator, createSLO } from '../fixtures/slo';
import type { EsqlSLODefinition } from './is_esql_slo';
import { validateEsqlIndicator } from './validate_esql_indicator';

const slo = createSLO({ indicator: createESQLCustomIndicator() }) as EsqlSLODefinition;

const columns = (numeratorType: string) => ({
  columns: [
    { name: 'slo.numerator', type: numeratorType },
    { name: 'slo.denominator', type: 'long' },
    { name: '@timestamp', type: 'date' },
  ],
  values: [],
});

describe('validateEsqlIndicator', () => {
  it('runs the rollup query with LIMIT 0', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockResolvedValue(columns('double'));

    await expect(validateEsqlIndicator(slo, esClient)).resolves.toBeUndefined();
    expect(esClient.esql.query).toHaveBeenCalledWith(
      { query: expect.stringMatching(/\| LIMIT 0$/) },
      { signal: undefined }
    );
  });

  it('rejects non numeric value columns', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockResolvedValue(columns('keyword'));

    await expect(validateEsqlIndicator(slo, esClient)).rejects.toThrow(
      new IllegalArgumentError(
        'Invalid ES|QL indicator: [slo.numerator] must be numeric, got [keyword]'
      )
    );
  });

  it('maps an ES 400 to an IllegalArgumentError with the ES reason', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockRejectedValue(
      new errors.ResponseError(
        elasticsearchClientMock.createApiResponse({
          statusCode: 400,
          body: { error: { type: 'parsing_exception', reason: 'mismatched input' } },
        })
      )
    );

    await expect(validateEsqlIndicator(slo, esClient)).rejects.toThrow(
      new IllegalArgumentError('Invalid ES|QL indicator: mismatched input')
    );
  });

  it('rethrows other errors', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const error = new Error('boom');
    esClient.esql.query.mockRejectedValue(error);

    await expect(validateEsqlIndicator(slo, esClient)).rejects.toBe(error);
  });
});
