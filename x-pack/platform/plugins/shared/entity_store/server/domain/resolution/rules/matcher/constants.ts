/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Group-size ceiling: decline the bucket rather than linking an arbitrary subset. */
export const GROUP_SIZE_CEILING = 100;

/**
 * Keyset page size for match-group rows. Must stay at or below ES|QL's
 * `result_truncation_max_size` (10_000) or a short page is treated as the last
 * page and remaining groups are skipped.
 */
export const MATCHER_PAGE_SIZE = 5_000;

/** Candidate match values per page; each page becomes the `IN (...)` list of one group query. */
export const MATCHER_CANDIDATE_PAGE_SIZE = 1_000;

export const ENGINE_METADATA_TYPE_FIELD = 'entity.EngineMetadata.Type';
export const RESOLVED_TO_FIELD = 'entity.relationships.resolution.resolved_to';
export const ENTITY_NAMESPACE_FIELD = 'entity.namespace';
export const FIRST_SEEN_FIELD = 'entity.lifecycle.first_seen';
export const ENTITY_TYPE = 'user';

/**
 * ES|QL output column names for the match-group query. The query builder and
 * the row parser both import these so a rename cannot silently drop every row.
 */
export const MATCH_GROUP_COLUMNS = {
  matchValue: 'match_value',
  ids: 'ids',
  unresolvedNs: 'unresolved_ns',
  existingTargets: 'existing_targets',
  unresolvedN: 'unresolved_n',
  unresolvedLocalN: 'unresolved_local_n',
  totalN: 'total_n',
} as const;

export const WATERMARK_COLUMN = 'max_ts';

/**
 * Watermark for a rule whose first full scan found no candidates. The
 * maintainer runs one full-scan rule per tick, so a rule left on a null
 * watermark would hold that slot every tick and starve the rules behind it.
 * Nothing is older than the epoch, so no entity created later is missed.
 */
export const EMPTY_SCAN_WATERMARK = '1970-01-01T00:00:00.000Z';
