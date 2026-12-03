/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * `_meta` key under which Fleet records the remote-cluster source index expressions it removed
 * from a transform's source at install time.
 */
export const TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY =
  'fleet_removed_remote_source_indices';

/**
 * Whether an index expression targets a remote cluster (`<cluster>:<index>`, e.g.
 * `*:metrics-endpoint.metadata_current_default*`). Mirrors ES
 * `RemoteClusterAware#isRemoteIndexName`.
 *
 * Index *names* cannot contain `:` (ES rejects it at index creation — see
 * `MetadataCreateIndexService#validateIndexOrAliasName`). So the only places a `:` can appear
 * in a valid index expression are:
 *   1. the remote-cluster separator: `<cluster>:<index>` (what we're detecting);
 *   2. the `::` data-stream selector separator (e.g. `logs::failures`);
 *   3. a timezone inside date-math, e.g. `<logs-{now/d{yyyy.MM.dd|+12:00}}>` — and date math is
 *      always wrapped in `<...>` (or `-<...>`), never bare.
 *
 * Hence: exclude anything starting with `<`/`-<` (date math, never remote), then treat the
 * FIRST `:` as the cluster separator unless it's a `::` selector. A trailing timezone colon
 * can't reach a non-date-math expression, so it never needs special handling here.
 */
export const isRemoteIndexExpression = (indexExpression: string): boolean => {
  if (
    indexExpression.length === 0 ||
    indexExpression.startsWith('<') ||
    indexExpression.startsWith('-<')
  ) {
    return false;
  }
  const separatorIndex = indexExpression.indexOf(':');
  return separatorIndex > 0 && !indexExpression.startsWith('::', separatorIndex);
};
