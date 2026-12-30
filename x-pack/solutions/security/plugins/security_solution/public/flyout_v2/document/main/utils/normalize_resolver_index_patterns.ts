/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNonLocalIndexName } from '@kbn/es-query';

/**
 * Matches `indexPatterns` / `indices` limits in
 * `common/endpoint/schema/resolver.ts` (`INDEX_PATTERN_MAX_LENGTH`, `maxSize: 100`).
 */
export const RESOLVER_INDEX_PATTERN_MAX_LENGTH = 1257;
export const RESOLVER_INDICES_MAX_SIZE = 100;

const packLocalPatternsByLength = (patterns: string[]): string[] => {
  if (patterns.length === 0) {
    return [];
  }

  const packed: string[] = [];
  let current = '';

  for (const pattern of patterns) {
    const candidate = current.length === 0 ? pattern : `${current},${pattern}`;
    if (candidate.length <= RESOLVER_INDEX_PATTERN_MAX_LENGTH) {
      current = candidate;
    } else {
      if (current.length > 0) {
        packed.push(current);
      }
      current = pattern;
    }
  }

  if (current.length > 0) {
    packed.push(current);
  }

  return packed;
};

/**
 * Splits comma-joined rule index entries, then packs local patterns so the list stays within the
 * resolver schema's per-entry length when the expanded count would exceed maxSize.
 *
 * Remote / project-qualified patterns (`cluster:index`) stay as their own entries. Packing them
 * with locals would make `stripRemoteIndexPatterns` treat the whole entry as remote and drop the
 * locals when other local entries remain.
 *
 * Does not truncate: if the result still exceeds maxSize (for example many remote patterns), the
 * request fails validation instead of silently searching a subset.
 */
export const normalizeResolverIndexPatterns = (indices: string[]): string[] => {
  const patterns = indices
    .flatMap((index) => index.split(','))
    .filter((pattern) => pattern.length > 0);

  if (patterns.length <= RESOLVER_INDICES_MAX_SIZE) {
    return patterns;
  }

  const local: string[] = [];
  const remote: string[] = [];
  for (const pattern of patterns) {
    if (isNonLocalIndexName(pattern)) {
      remote.push(pattern);
    } else {
      local.push(pattern);
    }
  }

  return [...packLocalPatternsByLength(local), ...remote];
};
