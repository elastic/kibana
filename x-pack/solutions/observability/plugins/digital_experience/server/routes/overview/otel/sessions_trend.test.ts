/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { LOCAL_INDICES } from '../../../../common/indices';
import { apdexAggregation } from '../../../lib/helpers/apdex';
import { getSessionsTrend } from './sessions_trend';

const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 0,
  end: 60_000,
  apdexThresholdMs: 2000,
  histogram: { interval: { value: 60, unit: 's' as const }, timeZone: 'UTC' },
};

const searchedWith = async (apdexThresholdMs: number) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockResolvedValue({ aggregations: undefined } as never);
  await getSessionsTrend(esClient, { ...PARAMS, apdexThresholdMs }, 60_000);
  return esClient.search.mock.calls[0][0] as unknown as {
    aggs: { started: { aggs: { trend: { aggs: Record<string, unknown> } } } };
  };
};

describe('getSessionsTrend', () => {
  it('counts the page loads of each bucket by Apdex band at the target of the request', async () => {
    const request = await searchedWith(2000);

    expect(request.aggs.started.aggs.trend.aggs.apdex).toEqual(
      apdexAggregation('load_time.histogram', 2000)
    );
  });

  it('follows a changed target, as nothing is stored in the summaries', async () => {
    const request = await searchedWith(1000);

    expect(request.aggs.started.aggs.trend.aggs.apdex).toEqual(
      apdexAggregation('load_time.histogram', 1000)
    );
  });
});
