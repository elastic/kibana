/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import { getTotalHitsCount } from './prefetch_previous_statuses';

/** The alerts that match `query`. The query can read the fields in `runtimeMappings`. */
export interface AlertsQuerySelection {
  query: estypes.QueryDslQueryContainer;
  runtimeMappings?: estypes.MappingRuntimeFields;
}

/**
 * Builds the request parts that select the alerts of a query.
 * The count, the prefetch and the update all use this function, so they match the same alerts.
 * `narrow` selects a part of these alerts. It does not change the filter.
 */
export const buildAlertsQuerySelection = (
  { query, runtimeMappings }: AlertsQuerySelection,
  narrow: Pick<estypes.QueryDslBoolQuery, 'should' | 'minimum_should_match'> = {}
): { query: estypes.QueryDslQueryContainer; runtime_mappings?: estypes.MappingRuntimeFields } => ({
  query: { bool: { filter: query, ...narrow } },
  ...(runtimeMappings ? { runtime_mappings: runtimeMappings } : {}),
});

/** Returns true when the selection has more alerts than `limit`. */
export const exceedsAlertSelectionLimit = async (
  esClient: ElasticsearchClient,
  index: string,
  selection: AlertsQuerySelection,
  limit: number
): Promise<boolean> => {
  // `_count` does not accept `runtime_mappings`, so this is a search without hits.
  const {
    hits,
    timed_out: timedOut,
    _shards: shards,
  } = await esClient.search({
    index,
    size: 0,
    track_total_hits: limit + 1,
    ignore_unavailable: true,
    ...buildAlertsQuerySelection(selection),
  });
  // An incomplete search counts fewer alerts than the update changes, so the limit is not safe.
  if (timedOut || shards.failed > 0) {
    throw new Error('Incomplete count of the alerts that the query matches');
  }
  return getTotalHitsCount(hits.total) > limit;
};
