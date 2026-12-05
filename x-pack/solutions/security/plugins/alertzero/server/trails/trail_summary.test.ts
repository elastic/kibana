/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { searchResponse } from './__fixtures__/fake_trail_deps';
import { getTrailSummary } from './trail_summary';

const withTagBuckets = (
  buckets: Array<{ key: string; doc_count: number }>
): estypes.SearchResponse<unknown> => ({
  ...searchResponse([]),
  aggregations: { tags: { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets } },
});

const indexNotFound = () =>
  Object.assign(new Error('index_not_found_exception: no such index'), {
    statusCode: 404,
    meta: { statusCode: 404, body: { error: { type: 'index_not_found_exception' } } },
  });

const setup = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const countPendingProposals = jest.fn(async () => 3);
  return { esClient, countPendingProposals };
};

describe('getTrailSummary', () => {
  it('sends one search with the range filter and the tags terms aggregation', async () => {
    const { esClient, countPendingProposals } = setup();
    esClient.search.mockResolvedValue(withTagBuckets([]));

    await getTrailSummary({ range: '7d' }, { esClient, spaceId: 'team-a', countPendingProposals });

    expect(esClient.search).toHaveBeenCalledTimes(1);
    const [body] = esClient.search.mock.calls[0];
    expect(body).toEqual({
      index: '.alerts-security.alerts-team-a',
      size: 0,
      query: { bool: { filter: [{ range: { '@timestamp': { gte: expect.any(String) } } }] } },
      aggs: {
        tags: {
          terms: {
            field: 'kibana.alert.workflow_tags',
            include: [
              'az:true_positive',
              'az:false_positive',
              'az:inconclusive',
              'az:triage_failed',
            ],
            size: 4,
          },
        },
      },
    });
    const { gte } = (
      body as { query: { bool: { filter: Array<{ range: { '@timestamp': { gte: string } } }> } } }
    ).query.bool.filter[0].range['@timestamp'];
    const ageMs = Date.now() - new Date(gte).getTime();
    expect(Math.abs(ageMs - 7 * 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
  });

  it('maps buckets to the five tiles and defaults missing buckets to 0', async () => {
    const { esClient, countPendingProposals } = setup();
    esClient.search.mockResolvedValue(
      withTagBuckets([
        { key: 'az:true_positive', doc_count: 11 },
        { key: 'az:false_positive', doc_count: 5 },
        { key: 'az:triage_failed', doc_count: 2 },
      ])
    );

    await expect(
      getTrailSummary({ range: '24h' }, { esClient, spaceId: 'default', countPendingProposals })
    ).resolves.toEqual({
      range: '24h',
      unit: 'alerts',
      truePositive: 11,
      falsePositive: 5,
      inconclusive: 0,
      failed: 2,
      pendingProposals: 3,
    });
  });

  it('returns zeros when the response carries no aggregation', async () => {
    const { esClient, countPendingProposals } = setup();
    esClient.search.mockResolvedValue(searchResponse([]));

    await expect(
      getTrailSummary({ range: '30d' }, { esClient, spaceId: 'default', countPendingProposals })
    ).resolves.toEqual({
      range: '30d',
      unit: 'alerts',
      truePositive: 0,
      falsePositive: 0,
      inconclusive: 0,
      failed: 0,
      pendingProposals: 3,
    });
  });

  it('returns all-zero counts when the alerts index does not exist, and still reads the proposals', async () => {
    const { esClient, countPendingProposals } = setup();
    esClient.search.mockRejectedValue(indexNotFound());

    await expect(
      getTrailSummary({ range: '24h' }, { esClient, spaceId: 'default', countPendingProposals })
    ).resolves.toEqual({
      range: '24h',
      unit: 'alerts',
      truePositive: 0,
      falsePositive: 0,
      inconclusive: 0,
      failed: 0,
      pendingProposals: 3,
    });
    expect(countPendingProposals).toHaveBeenCalledTimes(1);
  });

  it('rethrows a forbidden search error unchanged', async () => {
    const { esClient, countPendingProposals } = setup();
    const error = Object.assign(new Error('forbidden'), { statusCode: 403 });
    esClient.search.mockRejectedValue(error);

    await expect(
      getTrailSummary({ range: '24h' }, { esClient, spaceId: 'default', countPendingProposals })
    ).rejects.toBe(error);
  });

  it('rethrows a 404 that is not a missing index', async () => {
    const { esClient, countPendingProposals } = setup();
    const error = Object.assign(new Error('not found'), { statusCode: 404 });
    esClient.search.mockRejectedValue(error);

    await expect(
      getTrailSummary({ range: '24h' }, { esClient, spaceId: 'default', countPendingProposals })
    ).rejects.toBe(error);
  });

  it('rethrows when the pending proposals count fails', async () => {
    const { esClient } = setup();
    esClient.search.mockResolvedValue(withTagBuckets([]));
    const error = new Error('proposals unavailable');

    await expect(
      getTrailSummary(
        { range: '24h' },
        { esClient, spaceId: 'default', countPendingProposals: jest.fn().mockRejectedValue(error) }
      )
    ).rejects.toBe(error);
  });
});
