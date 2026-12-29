/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Elasticsearch features follow cluster privileges, so spaces can't disable them.
export const ES_FEATURES = [
  'security',
  'index_lifecycle_management',
  'snapshot_restore',
  'rollup_jobs',
  'reporting',
  'transform',
  'watcher',
];

/**
 * The catalogue the API is expected to return: the entries it returned, each with its expectation.
 * `foo` is expected even if the response omits it, because `foo_plugin` registers it in every
 * scenario, so a response without it fails instead of passing vacuously.
 */
export const getExpectedCatalogue = (
  catalogue: Record<string, boolean>,
  expectation: (catalogueId: string) => boolean
): Record<string, boolean> =>
  Object.fromEntries(
    Array.from(new Set(['foo', ...Object.keys(catalogue)]), (id) => [id, expectation(id)])
  );
