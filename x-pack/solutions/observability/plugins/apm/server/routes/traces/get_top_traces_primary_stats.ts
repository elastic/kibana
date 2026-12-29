/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sortBy } from 'lodash';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { ProcessorEvent } from '@kbn/observability-plugin/common';
import { termQuery } from '@kbn/observability-plugin/server';
import {
  calculateThroughputWithRange,
  getDurationFieldForTransactions,
} from '@kbn/apm-data-access-plugin/server/utils';
import type { TopTracesPrimaryStatsResponse } from '@kbn/apm-api-shared';
import type { AgentName } from '../../../typings/es_schemas/ui/fields/agent';
import { withApmSpan } from '../../utils/with_apm_span';
import { asMutableArray } from '../../../common/utils/as_mutable_array';
import { calculateImpactBuilder } from './calculate_impact_builder';
import { getProcessorEventForTransactions } from '../../lib/helpers/transactions';
import {
  AGENT_NAME,
  SERVICE_NAME,
  TRANSACTION_DURATION,
  TRANSACTION_DURATION_HISTOGRAM,
  TRANSACTION_TYPE,
  TRANSACTION_NAME,
} from '../../../common/es_fields/apm';
import type { RandomSampler } from '../../lib/helpers/get_random_sampler';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getRootTransactionFilters } from './get_root_transaction_filters';
import { getHdrOption } from './get_traces_latency_map';
import {
  estimateSelectedMeanDuration,
  getDurationEstimatePoints,
  getSelectionDocumentFilters,
  getSelectionDurationRange,
  getSelectionWindow,
} from './trace_selection';
import type { TraceSelection } from './trace_selection';

/** The keys of the ranges counted over a duration histogram: Elasticsearch orders them by bound. */
const SELECTED_RANGE_KEY = 'selected';
const ALL_RANGE_KEY = 'all';

type InSelection = { buckets: Array<{ key: string | number; doc_count: number }> } | undefined;

const countInRange = (inSelection: InSelection, key: string): number | undefined =>
  inSelection?.buckets.find((range) => range.key === key)?.doc_count;

export type BucketKey = Record<typeof TRANSACTION_NAME | typeof SERVICE_NAME, string>;

const COMPOSITE_PAGE_SIZE = 10000;
// Each bucket of a selection runs a histogram rank: the pages read in a request are bounded.
const MAX_COMPOSITE_PAGES = 5;

interface TopTracesParams {
  environment: string;
  kuery: string;
  transactionName?: string;
  searchAggregatedTransactions: boolean;
  start: number;
  end: number;
  apmEventClient: APMEventClient;
  randomSampler: RandomSampler;
  /** The region of the latency map the groups are narrowed to. */
  selection?: TraceSelection;
}

/**
 * The durations a selection keeps of the range it is read in, as the points the duration
 * histograms are ranked at: from the selection's bounds, or from the fastest and the slowest
 * transaction where it has none or the data ends before them.
 */
const getSelectionEstimatePoints = async ({
  apmEventClient,
  filter,
  durationRange,
}: {
  apmEventClient: APMEventClient;
  filter: QueryDslQueryContainer[];
  durationRange: { from?: number; to?: number };
}): Promise<number[] | undefined> => {
  const response = await apmEventClient.search('get_transaction_group_duration_bounds', {
    apm: { events: [ProcessorEvent.metric] },
    track_total_hits: false,
    size: 0,
    query: { bool: { filter } },
    aggs: {
      min: { min: { field: TRANSACTION_DURATION_HISTOGRAM } },
      max: { max: { field: TRANSACTION_DURATION_HISTOGRAM } },
    },
  });
  const min = response.aggregations?.min.value;
  const max = response.aggregations?.max.value;
  if (min === null || min === undefined || max === null || max === undefined) return undefined;
  // Just outside the data, so that the fastest and the slowest are between the points.
  const from = Math.max(durationRange.from ?? 0, min * 0.99);
  const to = Math.min(durationRange.to ?? Infinity, max * 1.01);
  return to > from ? getDurationEstimatePoints(from, to) : undefined;
};

export async function getTopTracesPrimaryStats({
  environment,
  kuery,
  transactionName,
  searchAggregatedTransactions,
  start,
  end,
  apmEventClient,
  randomSampler,
  selection,
}: TopTracesParams): Promise<TopTracesPrimaryStatsResponse> {
  return withApmSpan('get_top_traces_primary_stats', async () => {
    const durationField = getDurationFieldForTransactions(searchAggregatedTransactions);
    const durationRange = getSelectionDurationRange(selection);
    const filter: QueryDslQueryContainer[] = [
      ...termQuery(TRANSACTION_NAME, transactionName),
      ...getRootTransactionFilters({
        environment,
        kuery,
        start,
        end,
        searchAggregatedTransactions,
      }),
      ...getSelectionDocumentFilters({ start, end }, selection),
      // An event has its duration, which a selection filters. A metric document has the
      // histogram of many: its transactions inside the selection are counted per group.
      ...(durationRange && !searchAggregatedTransactions
        ? [{ range: { [TRANSACTION_DURATION]: { gte: durationRange.from, lt: durationRange.to } } }]
        : []),
    ];
    const estimatePoints =
      durationRange && searchAggregatedTransactions
        ? await getSelectionEstimatePoints({ apmEventClient, filter, durationRange })
        : undefined;
    // No transaction of the window is inside the duration range: no group is either.
    if (durationRange && searchAggregatedTransactions && !estimatePoints) return { items: [] };

    const hdr =
      durationRange && estimatePoints
        ? await getHdrOption({ apmEventClient, field: durationField })
        : {};

    const searchGroups = (after?: Record<string, string | number>) =>
      apmEventClient.search('get_transaction_group_stats', {
        apm: {
          events: [getProcessorEventForTransactions(searchAggregatedTransactions)],
        },
        track_total_hits: false,
        size: 0,
        query: {
          bool: {
            filter,
          },
        },
        aggs: {
          sample: {
            random_sampler: randomSampler,
            aggs: {
              transaction_groups: {
                composite: {
                  sources: asMutableArray([
                    { [SERVICE_NAME]: { terms: { field: SERVICE_NAME } } },
                    {
                      [TRANSACTION_NAME]: {
                        terms: { field: TRANSACTION_NAME },
                      },
                    },
                  ] as const),
                  // traces overview is hardcoded to 10000
                  size: COMPOSITE_PAGE_SIZE,
                  ...(after ? { after } : {}),
                },
                aggs: {
                  transaction_type: {
                    top_metrics: {
                      sort: {
                        '@timestamp': 'desc' as const,
                      },
                      metrics: [
                        {
                          field: TRANSACTION_TYPE,
                        } as const,
                        {
                          field: AGENT_NAME,
                        } as const,
                      ],
                    },
                  },
                  avg: {
                    avg: {
                      field: durationField,
                    },
                  },
                  sum: {
                    sum: {
                      field: durationField,
                    },
                  },
                  ...(durationRange && estimatePoints
                    ? {
                        // Leaves over the histogram: the transactions inside the selection and
                        // all of the group's, and the share of the group at or under each
                        // point of it.
                        in_selection: {
                          range: {
                            field: durationField,
                            ranges: [
                              { key: SELECTED_RANGE_KEY, ...durationRange },
                              { key: ALL_RANGE_KEY, from: 0 },
                            ],
                          },
                        },
                        duration_ranks: {
                          percentile_ranks: {
                            field: durationField,
                            values: estimatePoints,
                            ...hdr,
                            keyed: false as const,
                          },
                        },
                      }
                    : {}),
                },
              },
            },
          },
        },
      });

    // Without a selection, the first page is the table. With one, the groups of the selection
    // may come after pages of groups with no transaction inside it: continue until the pages
    // end or the table is full.
    type GroupsResponse = Awaited<ReturnType<typeof searchGroups>>;
    const buckets: NonNullable<
      GroupsResponse['aggregations']
    >['sample']['transaction_groups']['buckets'] = [];
    let after: Record<string, string | number> | undefined;
    // A full page may be followed by others: only a page with room left is known to be the last.
    let mayHaveMorePages = false;
    for (let page = 0; page < MAX_COMPOSITE_PAGES; page++) {
      const response = await searchGroups(after);
      const groupsPage = response.aggregations?.sample.transaction_groups;
      buckets.push(...(groupsPage?.buckets ?? []));
      mayHaveMorePages = (groupsPage?.buckets.length ?? 0) >= COMPOSITE_PAGE_SIZE;
      after = groupsPage?.after_key as Record<string, string | number> | undefined;
      const selectedSoFar = estimatePoints
        ? buckets.filter(
            (bucket) => (countInRange(bucket.in_selection, SELECTED_RANGE_KEY) ?? 0) > 0
          )
        : buckets;
      if (!estimatePoints || !after || selectedSoFar.length >= COMPOSITE_PAGE_SIZE) break;
    }

    const groups = buckets.map((bucket) => {
      const total = bucket.doc_count ?? 0;
      const exact = { bucket, count: total, avg: bucket.avg.value, sum: bucket.sum.value };
      if (!estimatePoints) return { ...exact, isEstimated: false };
      const count = countInRange(bucket.in_selection, SELECTED_RANGE_KEY) ?? 0;
      // Every transaction of the group is inside the selection: its sum is that of the group.
      if (count >= total) return { ...exact, isEstimated: false };
      const avg =
        estimateSelectedMeanDuration(
          estimatePoints,
          (bucket.duration_ranks?.values ?? []).map(({ value }) => value),
          { selected: count, total: countInRange(bucket.in_selection, ALL_RANGE_KEY) ?? total }
        ) ?? null;
      return { bucket, count, avg, sum: avg === null ? null : avg * count, isEstimated: true };
    });
    // A group of the window with no transaction inside the selection is not of the selection.
    const selectedGroups = estimatePoints ? groups.filter(({ count }) => count > 0) : groups;
    // The impact is relative to all the groups read, and the table keeps the most impactful of
    // them: cutting them in the order they were read would keep the first by name.
    const calculateImpact = calculateImpactBuilder(selectedGroups.map(({ sum }) => sum));
    const selected = estimatePoints
      ? sortBy(selectedGroups, ({ sum }) => -(sum ?? 0)).slice(0, COMPOSITE_PAGE_SIZE)
      : selectedGroups;
    // Some groups of the selection are not in the table: cut from it, or not read at all. On
    // events the query keeps only the groups of the selection, and its first page is the table.
    const isTruncated =
      durationRange !== undefined && (selectedGroups.length > selected.length || mayHaveMorePages);

    const window = getSelectionWindow({ start, end }, selection);

    const items = selected.map(({ bucket, count, avg, sum }) => {
      return {
        key: bucket.key as BucketKey,
        serviceName: bucket.key[SERVICE_NAME] as string,
        transactionName: bucket.key[TRANSACTION_NAME] as string,
        averageResponseTime: avg,
        transactionsPerMinute: calculateThroughputWithRange({
          start: window.start,
          end: window.end,
          value: count,
        }),
        transactionType: bucket.transaction_type.top[0].metrics[TRANSACTION_TYPE] as string,
        impact: calculateImpact(sum ?? 0),
        agentName: bucket.transaction_type.top[0].metrics[AGENT_NAME] as AgentName,
      };
    });

    return {
      // sort by impact by default so most impactful services are not cut off
      items: sortBy(items, 'impact').reverse(),
      ...(selected.some(({ isEstimated }) => isEstimated) ? { isLatencyEstimated: true } : {}),
      ...(isTruncated ? { isTruncated: true } : {}),
    };
  });
}
