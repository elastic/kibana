/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Matches `indexPatterns` / `indices` limits in
 * `common/endpoint/schema/resolver.ts` (`INDEX_PATTERN_MAX_LENGTH`, `maxSize: 100`).
 */
export const RESOLVER_INDEX_PATTERN_MAX_LENGTH = 1257;
export const RESOLVER_INDICES_MAX_SIZE = 100;

/**
 * Splits comma-joined rule index entries, then packs them so the list stays within the
 * resolver schema's per-entry length and array-size limits.
 */
export const normalizeResolverIndexPatterns = (indices: string[]): string[] => {
  const patterns = indices
    .flatMap((index) => index.split(','))
    .filter((pattern) => pattern.length > 0);

  if (patterns.length <= RESOLVER_INDICES_MAX_SIZE) {
    return patterns;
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

  // Length-greedy packing can still exceed maxSize when individual patterns are near the
  // per-entry ceiling; prefer a valid request over a 400 from the array bound.
  return packed.slice(0, RESOLVER_INDICES_MAX_SIZE);
};
