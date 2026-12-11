/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ResolvedLogView } from '@kbn/logs-shared-plugin/common';
import type { estypes } from '@elastic/elasticsearch';
import * as rt from 'io-ts';
import { isLeft } from 'fp-ts/Either';
import type {
  ExecutionTimeRange,
  UngroupedSearchQueryResponse,
} from '../../../../common/alerting/logs/log_threshold/types';
import { UngroupedSearchQueryResponseRT } from '../../../../common/alerting/logs/log_threshold/types';
import type {
  ChartPreviewGroupSort,
  GetLogAlertsChartPreviewDataAlertParamsSubset,
  Point,
  Series,
} from '../../../../common/http_api';
import { LOG_ALERTS_CHART_PREVIEW_GROUP_LIMIT } from '../../../../common/http_api';
import { commonSearchSuccessResponseFieldsRT } from '../../../../common/utils/elasticsearch_runtime_types';
import type { InfraPluginRequestHandlerContext } from '../../../types';
import type { KibanaFramework } from '../../adapters/framework/kibana_framework_adapter';
import { buildFiltersFromCriteria } from '../../../../common/alerting/logs/log_threshold/query_helpers';
import { getGroupedESQuery, getUngroupedESQuery } from './log_threshold_executor';
import {
  formatLogThresholdSearchResponseError,
  getSearchResponseErrorContext,
  type LogThresholdSearchResponseErrorContext,
} from './format_search_response_error';

const TOTAL_GROUPS_AGGREGATION = 'total_groups';
const GROUP_KEY_RUNTIME_FIELD = 'log_threshold_chart_preview_group_key';

export async function getChartPreviewData(
  requestContext: InfraPluginRequestHandlerContext,
  resolvedLogView: ResolvedLogView,
  callWithRequest: KibanaFramework['callWithRequest'],
  alertParams: GetLogAlertsChartPreviewDataAlertParamsSubset,
  buckets: number,
  executionTimeRange?: ExecutionTimeRange,
  groupSort: ChartPreviewGroupSort = 'highest'
): Promise<{ series: Series; totalGroups?: number }> {
  const { indices, timestampField, runtimeMappings } = resolvedLogView;
  const { groupBy, timeSize, timeUnit } = alertParams;
  const isGrouped = groupBy && groupBy.length > 0 ? true : false;

  // Charts will use an expanded time range
  const expandedAlertParams = {
    ...alertParams,
    timeSize: timeSize * buckets,
  };

  const { rangeFilter } = buildFiltersFromCriteria(
    expandedAlertParams,
    timestampField,
    executionTimeRange
  );

  const query = isGrouped
    ? getGroupedESQuery(
        expandedAlertParams,
        timestampField,
        indices,
        runtimeMappings,
        executionTimeRange
      )
    : getUngroupedESQuery(
        expandedAlertParams,
        timestampField,
        indices,
        runtimeMappings,
        executionTimeRange
      );

  if (!query) {
    throw new Error('ES query could not be built from the provided alert params');
  }

  const expandedQuery = addHistogramAggregationToQuery(
    query,
    rangeFilter,
    `${timeSize}${timeUnit}`,
    timestampField,
    isGrouped
  );

  if (isGrouped) {
    return getTopGroupsResults(
      toTopGroupsQuery(expandedQuery, groupBy, groupSort),
      requestContext,
      callWithRequest,
      { indexPattern: indices, groupBy }
    );
  }

  const series = processUngroupedResults(
    await getUngroupedResults(expandedQuery, requestContext, callWithRequest, {
      indexPattern: indices,
    })
  );

  return { series };
}

// The grouped query that powers the executor pages through every group with a composite
// aggregation. The preview only displays a few groups, so it asks Elasticsearch for the
// top groups by log entry count instead, and counts the groups separately.
const toTopGroupsQuery = (
  query: estypes.SearchRequest,
  groupBy: string[],
  groupSort: ChartPreviewGroupSort
): estypes.SearchRequest => {
  const groups = query.aggregations?.groups;
  if (!groups) {
    return query;
  }

  // Keep the sub-aggregations (histogram, context, filtered_results) and replace the composite.
  const { aggregations: subAggregations } = groups;
  const isNonOptimizedQuery = Boolean(subAggregations?.filtered_results);
  // In the non-optimized query every log entry in the range is grouped and the matching ones
  // are counted in filtered_results, so groups are ranked by that count. Ordering by a
  // single-bucket aggregation's name orders by its doc_count.
  const countPath = isNonOptimizedQuery ? 'filtered_results' : '_count';
  const order = { [countPath]: groupSort === 'lowest' ? 'asc' : 'desc' } as const;
  const size = LOG_ALERTS_CHART_PREVIEW_GROUP_LIMIT;

  const groupsAggregation: estypes.AggregationsAggregationContainer =
    groupBy.length === 1
      ? { terms: { field: groupBy[0], size, order }, aggregations: subAggregations }
      : {
          multi_terms: { terms: groupBy.map((field) => ({ field })), size, order },
          aggregations: subAggregations,
        };

  // A single group by field is counted directly. Several fields are combined into one
  // runtime field, emitted only when every field has a value, like the groups themselves.
  const totalGroupsAggregation: estypes.AggregationsAggregationContainer = {
    cardinality: { field: groupBy.length === 1 ? groupBy[0] : GROUP_KEY_RUNTIME_FIELD },
  };
  const groupKeyRuntimeMapping: estypes.MappingRuntimeFields =
    groupBy.length === 1
      ? {}
      : {
          [GROUP_KEY_RUNTIME_FIELD]: {
            type: 'keyword',
            script: {
              source: `
                StringBuilder key = new StringBuilder();
                for (def field : params.fields) {
                  if (!doc.containsKey(field) || doc[field].size() == 0) { return; }
                  if (key.length() > 0) { key.append('|'); }
                  key.append(doc[field].value);
                }
                emit(key.toString());
              `,
              params: { fields: groupBy },
            },
          },
        };

  return {
    ...query,
    runtime_mappings: { ...query.runtime_mappings, ...groupKeyRuntimeMapping },
    aggregations: {
      ...query.aggregations,
      groups: groupsAggregation,
      [TOTAL_GROUPS_AGGREGATION]: totalGroupsAggregation,
    },
  };
};

// Expand the same query that powers the executor with a date histogram aggregation
export const addHistogramAggregationToQuery = (
  query: estypes.SearchRequest,
  rangeFilter: any,
  interval: string,
  timestampField: string,
  isGrouped: boolean
) => {
  const histogramAggregation = {
    histogramBuckets: {
      date_histogram: {
        field: timestampField,
        fixed_interval: interval,
        // Utilise extended bounds to make sure we get a full set of buckets even if there are empty buckets
        // at the start and / or end of the range.
        extended_bounds: {
          min: rangeFilter.range[timestampField].gte,
          max: rangeFilter.range[timestampField].lte,
        },
      },
    },
  };

  if (!isGrouped) {
    query = {
      ...query,
      aggregations: histogramAggregation,
    };
    return query;
  }

  const aggs = query.aggregations;
  const groups = aggs?.groups;
  const groupsAggs = groups?.aggregations;

  if (!aggs || !groups || !groupsAggs) {
    return query;
  }

  const isOptimizedQuery = !groupsAggs.filtered_results;

  if (isOptimizedQuery) {
    query.aggregations = {
      ...aggs,
      groups: {
        ...groups,
        aggregations: {
          ...groupsAggs,
          ...histogramAggregation,
        },
      },
    };
  } else {
    query.aggregations = {
      ...aggs,
      groups: {
        ...groups,
        aggregations: {
          ...groupsAggs,
          filtered_results: {
            ...groupsAggs.filtered_results,
            aggregations: histogramAggregation,
          },
        },
      },
    };
  }

  return query;
};

const getUngroupedResults = async (
  query: object,
  requestContext: InfraPluginRequestHandlerContext,
  callWithRequest: KibanaFramework['callWithRequest'],
  errorContext: LogThresholdSearchResponseErrorContext = {}
) => {
  const searchResponse = await callWithRequest(requestContext, 'search', query);
  const decoded = UngroupedSearchQueryResponseRT.decode(searchResponse);

  if (isLeft(decoded)) {
    throw new Error(
      formatLogThresholdSearchResponseError({
        searchResponse,
        validationErrors: decoded.left,
        responseType: 'ungrouped',
        errorContext: getSearchResponseErrorContext(query, errorContext),
      })
    );
  }

  return decoded.right;
};

const histogramBucketsRT = rt.partial({
  histogramBuckets: rt.type({
    buckets: rt.array(rt.type({ key: rt.number, doc_count: rt.number })),
  }),
});

const groupKeyValueRT = rt.union([rt.string, rt.number, rt.boolean]);

const TopGroupsSearchQueryResponseRT = rt.intersection([
  commonSearchSuccessResponseFieldsRT,
  rt.type({
    aggregations: rt.intersection([
      rt.type({
        groups: rt.type({
          buckets: rt.array(
            rt.intersection([
              rt.type({
                // A terms bucket key is one value, a multi_terms bucket key is one value per field.
                key: rt.union([groupKeyValueRT, rt.array(groupKeyValueRT)]),
                doc_count: rt.number,
              }),
              histogramBucketsRT,
              rt.partial({
                filtered_results: rt.intersection([
                  rt.type({ doc_count: rt.number }),
                  histogramBucketsRT,
                ]),
              }),
            ])
          ),
        }),
      }),
      rt.partial({
        [TOTAL_GROUPS_AGGREGATION]: rt.type({ value: rt.number }),
      }),
    ]),
  }),
]);

type TopGroupsSearchQueryResponse = rt.TypeOf<typeof TopGroupsSearchQueryResponseRT>;

const getTopGroupsResults = async (
  query: estypes.SearchRequest,
  requestContext: InfraPluginRequestHandlerContext,
  callWithRequest: KibanaFramework['callWithRequest'],
  errorContext: LogThresholdSearchResponseErrorContext = {}
): Promise<{ series: Series; totalGroups?: number }> => {
  const searchResponse = await callWithRequest(requestContext, 'search', query);
  const decoded = TopGroupsSearchQueryResponseRT.decode(searchResponse);

  if (isLeft(decoded)) {
    throw new Error(
      formatLogThresholdSearchResponseError({
        searchResponse,
        validationErrors: decoded.left,
        responseType: 'grouped',
        errorContext: getSearchResponseErrorContext(query, errorContext),
      })
    );
  }

  const { aggregations } = decoded.right;
  return {
    series: processTopGroupsResults(aggregations.groups.buckets),
    totalGroups: aggregations[TOTAL_GROUPS_AGGREGATION]?.value,
  };
};

const processTopGroupsResults = (
  buckets: TopGroupsSearchQueryResponse['aggregations']['groups']['buckets']
): Series =>
  buckets.flatMap(({ key, histogramBuckets, filtered_results: filteredResults }) => {
    // The non-optimized query nests the histogram of the matching log entries in filtered_results.
    const histogram = filteredResults ? filteredResults.histogramBuckets : histogramBuckets;
    if (!histogram) {
      return [];
    }
    const id = Array.isArray(key) ? key.join(', ') : String(key);
    const points: Point[] = histogram.buckets.map(({ key: timestamp, doc_count: value }) => ({
      timestamp,
      value,
    }));
    return [{ id, points }];
  });

const processUngroupedResults = (results: UngroupedSearchQueryResponse): Series => {
  if (!results.aggregations?.histogramBuckets) return [];
  const points = results.aggregations.histogramBuckets.buckets.reduce<Point[]>(
    (pointsAcc, bucket) => {
      const { key, doc_count: count } = bucket;
      return [...pointsAcc, { timestamp: key, value: count }];
    },
    []
  );
  return [{ id: everythingSeriesName, points }];
};

const everythingSeriesName = i18n.translate(
  'xpack.infra.logs.alerting.threshold.everythingSeriesName',
  {
    defaultMessage: 'Log entries',
  }
);
