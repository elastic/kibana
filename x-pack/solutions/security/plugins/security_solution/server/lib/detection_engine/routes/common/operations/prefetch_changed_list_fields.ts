/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import { MAX_ALERTS_PER_TRIGGER } from '../../../../../../common/workflows/triggers';
// These generic helpers still live in prefetch_previous_statuses.ts. See
// https://github.com/elastic/security-team/issues/21317 for the rest of the split.
import {
  computeActualDelta,
  fetchAllAlertIdIndexWithSource,
  resolveIndex,
  wouldChange,
} from './prefetch_previous_statuses';
import type { IdIndexPairWithSource } from './prefetch_previous_statuses';

const summarizeListFieldChanges = (
  hits: IdIndexPairWithSource[],
  field: string,
  rawToAdd: string[],
  rawToRemove: string[],
  validToAdd: string[],
  validToRemove: string[]
): { changedIds: string[]; actualAdded: string[]; actualRemoved: string[] } => {
  const changedIds = Array.from(
    new Set(
      hits.filter((h) => wouldChange(h.source, field, rawToAdd, rawToRemove)).map((h) => h.id)
    )
  );
  const { actualAdded, actualRemoved } = computeActualDelta(
    hits.map((h) => h.source),
    validToAdd,
    validToRemove,
    field
  );
  return { changedIds, actualAdded, actualRemoved };
};

// Uses raw arrays for the change predicate so over-cap items that genuinely change a document
// still trigger; the payload uses the capped (valid*) arrays.
export const prefetchChangedListFieldIds = async (
  esClient: ElasticsearchClient,
  index: string | string[],
  ids: string[],
  field: string,
  rawToAdd: string[],
  rawToRemove: string[],
  validToAdd: string[],
  validToRemove: string[]
): Promise<{ changedIds: string[]; actualAdded: string[]; actualRemoved: string[] }> => {
  const hits = await fetchAllAlertIdIndexWithSource(esClient, index, ids, [field]);
  return summarizeListFieldChanges(hits, field, rawToAdd, rawToRemove, validToAdd, validToRemove);
};

// Matches only the documents the update would change, with the same predicate as `wouldChange`:
// an item to add that is absent, or an item to remove that is present. `must_not term` also
// matches a document with no value for the field. Mirrors prefetchPreviousStatusesByQuery, which
// excludes confirmed no-ops in Elasticsearch: the result window must hold changing documents,
// or a window full of no-ops hides a change that the update made past the cap.
const buildChangedOnlyQuery = (
  query: estypes.QueryDslQueryContainer,
  field: string,
  rawToAdd: string[],
  rawToRemove: string[]
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: query,
    should: [
      ...rawToAdd.map((item) => ({ bool: { must_not: [{ term: { [field]: item } }] } })),
      ...rawToRemove.map((item) => ({ term: { [field]: item } })),
    ],
    minimum_should_match: 1,
  },
});

// Reads at most MAX_ALERTS_PER_TRIGGER alerts that the update would change; `truncated` reports
// that more alerts change than the cap.
export const prefetchChangedListFieldIdsByQuery = async (
  esClient: ElasticsearchClient,
  index: string | string[],
  query: estypes.QueryDslQueryContainer,
  field: string,
  rawToAdd: string[],
  rawToRemove: string[],
  validToAdd: string[],
  validToRemove: string[]
): Promise<{
  changedIds: string[];
  actualAdded: string[];
  actualRemoved: string[];
  truncated: boolean;
}> => {
  // No item to add or remove means no document changes, so there is nothing to search for.
  if (rawToAdd.length === 0 && rawToRemove.length === 0) {
    return { changedIds: [], actualAdded: [], actualRemoved: [], truncated: false };
  }
  const searchResponse = await esClient.search({
    index: resolveIndex(index),
    query: buildChangedOnlyQuery(query, field, rawToAdd, rawToRemove),
    _source_includes: [field],
    size: MAX_ALERTS_PER_TRIGGER,
    track_total_hits: MAX_ALERTS_PER_TRIGGER + 1,
    ignore_unavailable: true,
  });
  if (searchResponse.timed_out || (searchResponse._shards.failed ?? 0) > 0) {
    throw new Error('Incomplete prefetch response; suppressing event to avoid an incomplete delta');
  }
  const totalHits = searchResponse.hits.total;
  const totalCount = typeof totalHits === 'number' ? totalHits : (totalHits?.value ?? 0);
  const hits = searchResponse.hits.hits.flatMap((hit) =>
    hit._id != null && hit._index != null
      ? [
          {
            id: hit._id,
            index: hit._index,
            source: (hit._source ?? {}) as Record<string, unknown>,
          },
        ]
      : []
  );
  return {
    ...summarizeListFieldChanges(hits, field, rawToAdd, rawToRemove, validToAdd, validToRemove),
    truncated: totalCount > MAX_ALERTS_PER_TRIGGER,
  };
};
