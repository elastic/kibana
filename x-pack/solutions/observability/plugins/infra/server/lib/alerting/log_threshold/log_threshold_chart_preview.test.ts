/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ResolvedLogView } from '@kbn/logs-shared-plugin/common';
import { Comparator } from '../../../../common/alerting/logs/log_threshold/types';
import type { GetLogAlertsChartPreviewDataAlertParamsSubset } from '../../../../common/http_api';
import type { InfraPluginRequestHandlerContext } from '../../../types';
import type { KibanaFramework } from '../../adapters/framework/kibana_framework_adapter';
import { addHistogramAggregationToQuery, getChartPreviewData } from './log_threshold_chart_preview';

interface FakeGroup {
  name: string;
  count: number;
}

interface FakeAggregation {
  composite?: {
    size: number;
    after?: Record<string, string>;
    sources: Array<Record<string, object>>;
  };
  terms?: { size: number; order?: object };
  multi_terms?: { size: number; order?: object };
  cardinality?: object;
  aggregations?: Record<string, object>;
  aggs?: Record<string, object>;
}

interface FakeSearchRequest {
  runtime_mappings?: Record<string, { script?: { source: string } }>;
  aggregations?: Record<string, FakeAggregation>;
  aggs?: Record<string, FakeAggregation>;
}

const searchResponseFields = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: { total: { value: 0 } },
};

// A minimal Elasticsearch that answers the grouped preview searches the way the real one does:
// composite pages in key order with an after_key, terms and multi_terms ordered by count, and
// cardinality with the number of distinct groups.
const createFakeGroupedSearch = (groups: FakeGroup[]) => {
  const requests: FakeSearchRequest[] = [];

  const search = async (
    _context: InfraPluginRequestHandlerContext,
    _endpoint: string,
    request: FakeSearchRequest
  ) => {
    requests.push(structuredClone(request));
    const aggs = request.aggregations ?? request.aggs ?? {};
    const { groups: groupsAgg } = aggs;
    const subAggs = groupsAgg.aggregations ?? groupsAgg.aggs ?? {};
    const isNested = 'filtered_results' in subAggs;

    const toBucket = (group: FakeGroup, key: Record<string, string> | string | string[]) => {
      const histogram = {
        histogramBuckets: { buckets: [{ key: 0, doc_count: group.count }] },
      };
      return isNested
        ? {
            key,
            doc_count: group.count,
            filtered_results: { doc_count: group.count, ...histogram },
          }
        : { key, doc_count: group.count, ...histogram };
    };

    const cardinalityResults = Object.fromEntries(
      Object.entries(aggs)
        .filter(([, agg]) => agg.cardinality !== undefined)
        .map(([name]) => [name, { value: groups.length }])
    );

    // A group's name holds the values of each group by field, joined with ', '.
    const valuesOf = (group: FakeGroup) => group.name.split(', ');

    if (groupsAgg.composite) {
      const { size, after, sources } = groupsAgg.composite;
      const sourceNames = sources.map((source) => Object.keys(source)[0]);
      const compositeKey = (group: FakeGroup) =>
        Object.fromEntries(sourceNames.map((name, index) => [name, valuesOf(group)[index]]));
      const sorted = [...groups].sort((a, b) => a.name.localeCompare(b.name));
      const afterName = after ? sourceNames.map((name) => after[name]).join(', ') : undefined;
      const start = afterName ? sorted.findIndex((group) => group.name === afterName) + 1 : 0;
      const page = sorted.slice(start, start + size);
      // Like Elasticsearch, return an after_key for every page that has buckets.
      const afterKey = page.length > 0 ? { after_key: compositeKey(page[page.length - 1]) } : {};
      return {
        ...searchResponseFields,
        aggregations: {
          ...cardinalityResults,
          groups: {
            buckets: page.map((group) => toBucket(group, compositeKey(group))),
            ...afterKey,
          },
        },
      };
    }

    const termsAgg = groupsAgg.terms ?? groupsAgg.multi_terms;
    if (!termsAgg) {
      throw new Error('Unexpected groups aggregation in the fake Elasticsearch');
    }
    // Like Elasticsearch, accept only _count, _key or the name of a sub-aggregation as order paths.
    const orderPaths = Object.keys(termsAgg.order ?? {});
    const invalidPath = orderPaths.find(
      (path) => path !== '_count' && path !== '_key' && !(path in subAggs)
    );
    if (invalidPath) {
      throw new Error(`Invalid aggregation order path [${invalidPath}]`);
    }
    const isAscending = JSON.stringify(termsAgg.order ?? {}).includes('"asc"');
    const sorted = [...groups].sort((a, b) =>
      isAscending ? a.count - b.count : b.count - a.count
    );
    return {
      ...searchResponseFields,
      aggregations: {
        ...cardinalityResults,
        groups: {
          buckets: sorted
            .slice(0, termsAgg.size)
            .map((group) => toBucket(group, groupsAgg.multi_terms ? valuesOf(group) : group.name)),
        },
      },
    };
  };

  return { search, requests };
};

describe('getChartPreviewData', () => {
  const requestContext = {} as unknown as InfraPluginRequestHandlerContext;
  const resolvedLogView = {
    indices: 'logs-*',
    timestampField: '@timestamp',
    runtimeMappings: {},
  } as unknown as ResolvedLogView;

  // 2,500 groups with distinct counts from 1 to 2,500, in a scrambled order.
  const TOTAL_GROUPS = 2500;
  const manyGroups: FakeGroup[] = Array.from({ length: TOTAL_GROUPS }, (_, index) => ({
    name: `endpoint-${String(index).padStart(4, '0')}`,
    count: ((index * 37) % TOTAL_GROUPS) + 1,
  }));
  const namesWithCounts = (counts: number[]) =>
    counts.map((count) => manyGroups.find((group) => group.count === count)?.name);

  const groupedParams = (
    comparator: Comparator
  ): GetLogAlertsChartPreviewDataAlertParamsSubset => ({
    criteria: [{ field: 'log.level', comparator: Comparator.EQ, value: 'error' }],
    count: { comparator, value: 0 },
    timeSize: 1,
    timeUnit: 'h',
    groupBy: ['endpoint'],
  });

  it('fetches only the highest-count groups in one search and reports the total number of groups', async () => {
    const { search, requests } = createFakeGroupedSearch(manyGroups);

    const result = await getChartPreviewData(
      requestContext,
      resolvedLogView,
      search as unknown as KibanaFramework['callWithRequest'],
      groupedParams(Comparator.GT),
      5
    );

    expect(requests).toHaveLength(1);
    expect(result.series.map((serie) => serie.id)).toEqual(
      namesWithCounts([2500, 2499, 2498, 2497, 2496])
    );
    expect(result.totalGroups).toBe(TOTAL_GROUPS);
  });

  it('fetches only the lowest-count groups in one search when asked for the lowest groups', async () => {
    const { search, requests } = createFakeGroupedSearch(manyGroups);

    const result = await getChartPreviewData(
      requestContext,
      resolvedLogView,
      search as unknown as KibanaFramework['callWithRequest'],
      groupedParams(Comparator.LT),
      5,
      undefined,
      'lowest'
    );

    expect(requests).toHaveLength(1);
    expect(result.series.map((serie) => serie.id)).toEqual(namesWithCounts([1, 2, 3, 4, 5]));
    expect(result.totalGroups).toBe(TOTAL_GROUPS);
  });

  it('joins the values of several group by fields into one series name', async () => {
    const { search } = createFakeGroupedSearch([{ name: 'host-a, checkout', count: 3 }]);

    const result = await getChartPreviewData(
      requestContext,
      resolvedLogView,
      search as unknown as KibanaFramework['callWithRequest'],
      { ...groupedParams(Comparator.GT), groupBy: ['host.name', 'service.name'] },
      5
    );

    expect(result.series).toEqual([
      { id: 'host-a, checkout', points: [{ timestamp: 0, value: 3 }] },
    ]);
  });

  it('skips group by fields that are not mapped in an index when combining several fields', async () => {
    const { search, requests } = createFakeGroupedSearch([{ name: 'host-a, checkout', count: 3 }]);

    await getChartPreviewData(
      requestContext,
      resolvedLogView,
      search as unknown as KibanaFramework['callWithRequest'],
      { ...groupedParams(Comparator.GT), groupBy: ['host.name', 'service.name'] },
      5
    );

    // `doc[field]` throws for a field that is not in the mapping, which would fail every shard
    // of such an index, so the script has to check the mapping before reading the field.
    const [{ runtime_mappings: runtimeMappings }] = requests;
    const scripts = Object.values(runtimeMappings ?? {}).map(({ script }) => script?.source);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain('!doc.containsKey(field) || doc[field].size() == 0');
  });

  it('returns one series for all log entries when there is no group by', async () => {
    const search = jest.fn().mockResolvedValue({
      ...searchResponseFields,
      aggregations: {
        histogramBuckets: {
          buckets: [
            { key: 1000, doc_count: 4 },
            { key: 2000, doc_count: 6 },
          ],
        },
      },
    });

    const result = await getChartPreviewData(
      requestContext,
      resolvedLogView,
      search as unknown as KibanaFramework['callWithRequest'],
      { ...groupedParams(Comparator.GT), groupBy: [] },
      5
    );

    expect(search).toHaveBeenCalledTimes(1);
    expect(result.series).toEqual([
      {
        id: 'Log entries',
        points: [
          { timestamp: 1000, value: 4 },
          { timestamp: 2000, value: 6 },
        ],
      },
    ]);
  });
});

describe('addHistogramAggregationToQuery', () => {
  const rangeFilter = {
    range: {
      '@timestamp': {
        gte: 'now-1h/h',
        lte: 'now',
      },
    },
  };

  const interval = '1m';
  const timestampField = '@timestamp';

  it('should add histogram aggregation to a non-grouped query', () => {
    const query = {
      query: {
        match_all: {},
      },
    };

    const result = addHistogramAggregationToQuery(
      query,
      rangeFilter,
      interval,
      timestampField,
      false
    );

    expect(result.aggregations).toHaveProperty('histogramBuckets');
    expect(result.aggregations!.histogramBuckets).toEqual({
      date_histogram: {
        field: '@timestamp',
        fixed_interval: '1m',
        extended_bounds: {
          min: 'now-1h/h',
          max: 'now',
        },
      },
    });
  });

  it('should add histogram inside grouped query (optimized case)', () => {
    const query = {
      aggregations: {
        groups: {
          terms: {
            field: 'user.id',
          },
          aggregations: {},
        },
      },
    };

    const result = addHistogramAggregationToQuery(
      query,
      rangeFilter,
      interval,
      timestampField,
      true
    );

    expect(result.aggregations!.groups.aggregations).toHaveProperty('histogramBuckets');
    expect(result.aggregations!.groups.aggregations!.histogramBuckets).toEqual({
      date_histogram: {
        field: '@timestamp',
        fixed_interval: '1m',
        extended_bounds: {
          min: 'now-1h/h',
          max: 'now',
        },
      },
    });
  });

  it('should add histogram inside filtered_results if it exists (non-optimized case)', () => {
    const query = {
      aggregations: {
        groups: {
          terms: {
            field: 'user.id',
          },
          aggregations: {
            filtered_results: {
              filter: {
                term: { status: 'ok' },
              },
              aggregations: {},
            },
          },
        },
      },
    };

    const result = addHistogramAggregationToQuery(
      query,
      rangeFilter,
      interval,
      timestampField,
      true
    );

    expect(result.aggregations!.groups.aggregations!.filtered_results.aggregations).toHaveProperty(
      'histogramBuckets'
    );
    expect(
      result.aggregations!.groups.aggregations!.filtered_results.aggregations!.histogramBuckets
    ).toEqual({
      date_histogram: {
        field: '@timestamp',
        fixed_interval: '1m',
        extended_bounds: {
          min: 'now-1h/h',
          max: 'now',
        },
      },
    });
  });

  it('should return the original query if grouped but required structure is missing', () => {
    const query = {
      aggregations: {},
    };

    const result = addHistogramAggregationToQuery(
      query,
      rangeFilter,
      interval,
      timestampField,
      true
    );

    expect(result).toEqual(query);
  });
});
