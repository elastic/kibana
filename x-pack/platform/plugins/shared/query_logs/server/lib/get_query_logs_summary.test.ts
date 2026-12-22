/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { BACKGROUND_FILTER, PROBLEM_FILTER, PROBLEM_FILTERS } from '../../common/query_filters';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID } from '../constants';
import { getQueryLogsSummary } from './get_query_logs_summary';

const to = 1700000000123;
const request = { range: '1h', to, clusterUuid: 'a' } as const;
const selectedCluster = { term: { 'elasticsearch.cluster.uuid': 'a' } };
const from = to - 3600000;
const emptyLatency = { values: { '50.0': null, '95.0': null } };
const cluster = (uuid: string, name?: string) => ({
  key: { uuid },
  doc_count: 1,
  names: { buckets: name ? [{ key: name, doc_count: 1 }] : [] },
});
const response = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { hits: [], total: { value: 12, relation: 'eq' as const } },
  aggregations: {
    clusters: { buckets: [cluster('a', 'Alpha'), cluster('b')] },
    hidden: { doc_count: 5, problems: { doc_count: 2 } },
    metrics: {
      doc_count: 3,
      problems: { doc_count: 1 },
      failed: { doc_count: 1 },
      timedOut: { doc_count: 1 },
      partial: { doc_count: 1 },
      slow: { doc_count: 2 },
      latency: { values: { '50.0': 510, '95.0': 620 } },
      timeline: {
        buckets: Array.from({ length: 60 }, (_, index) => ({
          key: from + index * 60000,
          doc_count: index === 0 ? 3 : 0,
          problems: { doc_count: index === 0 ? 1 : 0 },
          latency: index === 0 ? { values: { '50.0': 510, '95.0': 620 } } : emptyLatency,
        })),
      },
    },
  },
};

describe('getQueryLogsSummary', () => {
  const createClient = () => elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;
  const { signal } = new AbortController();

  it('scopes visible and hidden counts by cluster and counts overlapping problems once', async () => {
    const client = createClient();
    client.search.mockResolvedValue(response);
    const summary = await getQueryLogsSummary(client, request, signal);
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: QUERY_LOGS_INDEX,
        size: 0,
        track_total_hits: false,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [{ range: { '@timestamp': { gte: from, lt: to } } }],
            must_not: [{ term: { 'http.request.headers.x_opaque_id': 'kibana:queryLogs' } }],
          },
        },
      }),
      { signal, opaqueId: 'kibana:queryLogs' }
    );
    expect(client.search.mock.calls[0][0]?.aggs).toMatchObject({
      clusters: {
        composite: { sources: [{ uuid: { terms: { field: 'elasticsearch.cluster.uuid' } } }] },
      },
      hidden: {
        filter: { bool: { filter: [selectedCluster, BACKGROUND_FILTER] } },
        aggs: { problems: { filter: PROBLEM_FILTER } },
      },
      metrics: {
        filter: { bool: { filter: [selectedCluster], must_not: [BACKGROUND_FILTER] } },
        aggs: {
          problems: { filter: PROBLEM_FILTER },
          failed: { filter: PROBLEM_FILTERS.failed },
          timedOut: { filter: PROBLEM_FILTERS.timedOut },
          partial: { filter: PROBLEM_FILTERS.partial },
          slow: { filter: { range: { 'elasticsearch.querylog.took_millis': { gte: 500 } } } },
          timeline: {
            aggs: { problems: { filter: PROBLEM_FILTER } },
            date_histogram: {
              fixed_interval: '60000ms',
              offset: `${from % 60000}ms`,
              min_doc_count: 0,
              extended_bounds: { min: from - (from % 60000), max: to - (to % 60000) - 60000 },
            },
          },
        },
      },
    });
    expect(summary).toMatchObject({
      from,
      to,
      intervalMs: 60000,
      total: 3,
      problems: 1,
      failed: 1,
      timedOut: 1,
      partial: 1,
      hidden: 5,
      hiddenProblems: 2,
      slow: 2,
      median: 510,
      p95: 620,
      clusters: [{ uuid: 'a', name: 'Alpha' }, { uuid: 'b' }],
    });
    expect(summary.buckets[0]).toEqual({
      timestamp: from,
      count: 3,
      problems: 1,
      median: 510,
      p95: 620,
    });
    expect(summary.buckets[1]).toEqual({
      timestamp: from + 60000,
      count: 0,
      problems: 0,
      median: null,
      p95: null,
    });
  });

  it('omits hidden counts from the search when background activity is included', async () => {
    const client = createClient();
    const { clusters, metrics } = response.aggregations;
    client.search.mockResolvedValue({ ...response, aggregations: { clusters, metrics } });
    const summary = await getQueryLogsSummary(
      client,
      { ...request, includeBackground: true },
      signal
    );
    const aggs = client.search.mock.calls[0][0]?.aggs;
    expect(aggs?.metrics.filter).toEqual(selectedCluster);
    expect(aggs).not.toHaveProperty('hidden');
    expect(summary).toMatchObject({ hidden: 0, hiddenProblems: 0, total: 3 });
  });

  it('pages through cluster options without recomputing metrics or inventing latency', async () => {
    const client = createClient();
    const buckets = Array.from({ length: 500 }, (_, index) => cluster(String(index)));
    client.search
      .mockResolvedValueOnce({
        ...response,
        aggregations: {
          clusters: { buckets, after_key: { uuid: 'next' } },
          hidden: response.aggregations.hidden,
          metrics: { ...response.aggregations.metrics, latency: emptyLatency },
        },
      })
      .mockResolvedValueOnce({
        ...response,
        aggregations: { clusters: { buckets: [cluster('last')] } },
      });
    const summary = await getQueryLogsSummary(client, { range: '1h', to }, signal);
    expect(client.search.mock.calls[1][1]).toEqual({ signal, opaqueId: QUERY_LOGS_OPAQUE_ID });
    expect(client.search.mock.calls[0][0]?.aggs).toMatchObject({
      metrics: { filter: { bool: { filter: [{ match_all: {} }], must_not: [BACKGROUND_FILTER] } } },
      hidden: { filter: { bool: { filter: [{ match_all: {} }, BACKGROUND_FILTER] } } },
    });
    const nextPage = client.search.mock.calls[1][0]?.aggs;
    expect(nextPage).toMatchObject({ clusters: { composite: { after: { uuid: 'next' } } } });
    expect(nextPage).not.toHaveProperty('metrics');
    expect(nextPage).not.toHaveProperty('hidden');
    expect(summary.clusters).toHaveLength(501);
    expect(summary.clusters[500]).toEqual({ uuid: 'last' });
    expect(summary).toMatchObject({ median: null, p95: null, hidden: 5, hiddenProblems: 2 });
  });

  it.each([
    { cursor: 'missing', afterKey: undefined, searches: 1 },
    { cursor: 'repeated', afterKey: { uuid: '499' }, searches: 2 },
  ])('rejects a full cluster page with a $cursor cursor', async ({ afterKey, searches }) => {
    const client = createClient();
    const buckets = Array.from({ length: 500 }, (_, index) => cluster(String(index)));
    client.search.mockResolvedValue({
      ...response,
      aggregations: { ...response.aggregations, clusters: { buckets, after_key: afterKey } },
    });
    await expect(getQueryLogsSummary(client, request, signal)).rejects.toThrow('cluster page');
    expect(client.search).toHaveBeenCalledTimes(searches);
  });

  it('does not request another cluster page after cancellation', async () => {
    const client = createClient();
    const controller = new AbortController();
    const buckets = Array.from({ length: 500 }, (_, index) => cluster(String(index)));
    client.search.mockResolvedValueOnce({
      ...response,
      aggregations: {
        clusters: { buckets, after_key: { uuid: 'next' } },
        hidden: response.aggregations.hidden,
        metrics: response.aggregations.metrics,
      },
    });
    const pending = getQueryLogsSummary(client, request, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it.each([
    { range: '24h', intervalMs: 900000, count: 96 },
    { range: '7d', intervalMs: 7200000, count: 84 },
  ] as const)(
    'returns empty $range buckets without latency',
    async ({ range, intervalMs, count }) => {
      const client = createClient();
      const start = to - count * intervalMs;
      const buckets = Array.from({ length: count }, (_, index) => ({
        key: start + index * intervalMs,
        doc_count: 0,
        problems: { doc_count: 0 },
        latency: emptyLatency,
      }));
      client.search.mockResolvedValue({
        ...response,
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        aggregations: {
          clusters: { buckets: [] },
          hidden: { doc_count: 0, problems: { doc_count: 0 } },
          metrics: {
            doc_count: 0,
            problems: { doc_count: 0 },
            failed: { doc_count: 0 },
            timedOut: { doc_count: 0 },
            partial: { doc_count: 0 },
            slow: { doc_count: 0 },
            latency: emptyLatency,
            timeline: { buckets },
          },
        },
      });
      const summary = await getQueryLogsSummary(client, { range, to }, signal);
      expect(summary).toMatchObject({
        from: start,
        to,
        intervalMs,
        total: 0,
        median: null,
        p95: null,
      });
      expect(summary.buckets).toHaveLength(count);
    }
  );

  it.each([
    { timed_out: true },
    { terminated_early: true },
    { _shards: { ...response._shards, failed: 1 } },
    { aggregations: undefined },
    { aggregations: { clusters: { buckets: [] } } },
    { aggregations: { clusters: { buckets: [] }, metrics: response.aggregations.metrics } },
    {
      aggregations: {
        ...response.aggregations,
        metrics: { ...response.aggregations.metrics, timeline: { buckets: [] } },
      },
    },
  ])('rejects an incomplete search %j', async (partial) => {
    const client = createClient();
    client.search.mockResolvedValue({ ...response, ...partial });
    await expect(getQueryLogsSummary(client, request, signal)).rejects.toThrow('Incomplete');
  });
});
