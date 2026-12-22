/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import {
  QUERY_LOGS_INDEX,
  QUERY_LOGS_OPAQUE_ID,
  QUERY_LOGS_SELF_SEARCH,
} from '../../common/constants';
import { BACKGROUND_FILTER, PROBLEM_FILTER } from '../../common/query_filters';
import { getQueryLogSources } from './get_query_log_sources';

const scope = { range: '1h', to: 3600100, clusterUuid: 'a' } as const;
const { signal } = new AbortController();
const response = {
  took: 1,
  timed_out: false,
  hits: { hits: [] },
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
};

const bucket = (
  apiKey: string | null,
  user: string | null,
  count: number,
  p95: number | null = null
) => ({
  key: { apiKey, user },
  doc_count: count,
  problems: { doc_count: 1 },
  latency: { values: { '95.0': p95 } },
});
describe('getQueryLogSources', () => {
  it('ranks pairs by count, retaining missing attribution and zero latency', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    client.search.mockResolvedValueOnce({
      ...response,
      aggregations: {
        sources: {
          buckets: [
            bucket(null, null, 1),
            bucket(null, 'A', 3),
            bucket('key', null, 2),
            bucket('key', 'A', 5, 0),
            bucket('key', 'B', 4, 10),
          ],
        },
      },
    });
    expect(await getQueryLogSources(client, scope, signal)).toEqual([
      { apiKey: 'key', user: 'A', count: 5, problems: 1, p95: 0 },
      { apiKey: 'key', user: 'B', count: 4, problems: 1, p95: 10 },
      { user: 'A', count: 3, problems: 1, p95: null },
      { apiKey: 'key', count: 2, problems: 1, p95: null },
      { count: 1, problems: 1, p95: null },
    ]);
    expect(client.search).toHaveBeenCalledWith(
      {
        index: QUERY_LOGS_INDEX,
        size: 0,
        track_total_hits: false,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { range: { '@timestamp': { gte: 100, lt: scope.to } } },
              { term: { 'elasticsearch.cluster.uuid': 'a' } },
            ],
            must_not: [QUERY_LOGS_SELF_SEARCH, BACKGROUND_FILTER],
          },
        },
        aggs: {
          sources: {
            composite: {
              size: 500,
              sources: [
                { apiKey: { terms: { field: 'apikey.name', missing_bucket: true } } },
                { user: { terms: { field: 'user.name', missing_bucket: true } } },
              ],
            },
            aggs: {
              latency: {
                percentiles: { field: 'elasticsearch.querylog.took_millis', percents: [95] },
              },
              problems: { filter: PROBLEM_FILTER },
            },
          },
        },
      },
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
  });

  const after = { apiKey: null, user: 'user499' };
  const firstPage = {
    ...response,
    aggregations: {
      sources: {
        after_key: after,
        buckets: Array.from({ length: 500 }, (_, index) => bucket(null, `user${index}`, index + 1)),
      },
    },
  };

  it('keeps the global top ten even when the biggest source is on a later page', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    client.search.mockResolvedValueOnce(firstPage).mockResolvedValueOnce({
      ...response,
      aggregations: { sources: { buckets: [bucket('key', 'owner', 901)] } },
    });
    const rows = await getQueryLogSources(client, { ...scope, includeBackground: true }, signal);
    for (const [search] of client.search.mock.calls) {
      expect(search?.query?.bool?.must_not).toEqual([QUERY_LOGS_SELF_SEARCH]);
    }
    expect(client.search.mock.calls[1][0]?.aggs?.sources.composite?.after).toEqual(after);
    expect(rows.map(({ count }) => count)).toEqual([
      901, 500, 499, 498, 497, 496, 495, 494, 493, 492,
    ]);
  });

  it.each([
    { cursor: 'missing', afterKey: undefined, searches: 1 },
    { cursor: 'repeated', afterKey: after, searches: 2 },
  ])('rejects a full page with a $cursor cursor', async ({ afterKey, searches }) => {
    const client = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    const { buckets } = firstPage.aggregations.sources;
    client.search.mockResolvedValue({
      ...response,
      aggregations: { sources: { buckets, after_key: afterKey } },
    });
    await expect(getQueryLogSources(client, scope, signal)).rejects.toThrow('source page');
    expect(client.search).toHaveBeenCalledTimes(searches);
  });

  it('stops paging when the tab closes', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    client.search.mockResolvedValueOnce(firstPage);
    const controller = new AbortController();
    const pending = getQueryLogSources(client, scope, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it('rejects incomplete aggregations', async () => {
    const client = elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
    client.search.mockResolvedValue({
      ...response,
      timed_out: true,
      aggregations: { sources: { buckets: [] } },
    });
    await expect(getQueryLogSources(client, scope, signal)).rejects.toThrow('Incomplete');
  });
});
