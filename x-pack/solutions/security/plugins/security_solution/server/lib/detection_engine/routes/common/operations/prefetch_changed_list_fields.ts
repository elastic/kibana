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

// Matches only the documents the update would change, so a window of no-ops cannot hide a change
// made past the cap. Same predicate as `wouldChange`, where `must_not term` also matches an alert
// with no value for the field. One clause for each addition, since "missing at least one" has no
// single-clause form; one `terms` for all removals. Returns nothing if there is nothing to change.
const buildChangedOnlyQuery = (
  query: estypes.QueryDslQueryContainer,
  field: string,
  toAdd: string[],
  toRemove: string[]
): estypes.QueryDslQueryContainer | undefined => {
  const should: estypes.QueryDslQueryContainer[] = toAdd.map((item) => ({
    bool: { must_not: [{ term: { [field]: item } }] },
  }));
  if (toRemove.length) {
    should.push({ terms: { [field]: toRemove } });
  }
  if (!should.length) {
    return undefined;
  }
  return { bool: { filter: query, should, minimum_should_match: 1 } };
};

// Reads at most MAX_ALERTS_PER_TRIGGER alerts that the update would change; `truncated` reports
// that more alerts change than the cap.
export const prefetchChangedListFieldIdsByQuery = async (
  esClient: ElasticsearchClient,
  index: string | string[],
  {
    query,
    runtimeMappings,
  }: { query: estypes.QueryDslQueryContainer; runtimeMappings?: estypes.MappingRuntimeFields },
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
  // The update script de-dupes the lists. The query must do the same, or a repeated
  // assignee costs a clause and does nothing.
  const changedOnlyQuery = buildChangedOnlyQuery(
    query,
    field,
    [...new Set(rawToAdd)],
    [...new Set(rawToRemove)]
  );
  if (!changedOnlyQuery) {
    return { changedIds: [], actualAdded: [], actualRemoved: [], truncated: false };
  }
  // The search must read the same fields as the update. If the fields are different, the
  // two requests match different alerts. The event then reports an alert that did not change.
  const searchResponse = await esClient.search({
    index: resolveIndex(index),
    query: changedOnlyQuery,
    _source_includes: [field],
    size: MAX_ALERTS_PER_TRIGGER,
    track_total_hits: MAX_ALERTS_PER_TRIGGER + 1,
    ignore_unavailable: true,
    ...(runtimeMappings ? { runtime_mappings: runtimeMappings } : {}),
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
