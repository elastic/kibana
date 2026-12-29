/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  normalizeResolverIndexPatterns,
  RESOLVER_INDEX_PATTERN_MAX_LENGTH,
  RESOLVER_INDICES_MAX_SIZE,
} from './normalize_resolver_index_patterns';

describe('normalizeResolverIndexPatterns', () => {
  it('splits comma-joined entries when the result stays within the array bound', () => {
    expect(normalizeResolverIndexPatterns(['logs-a-*,logs-b-*'])).toEqual(['logs-a-*', 'logs-b-*']);
  });

  it('packs patterns back into comma-joined entries when splitting would exceed the array bound', () => {
    const patterns = Array.from({ length: RESOLVER_INDICES_MAX_SIZE + 1 }, (_, i) => `i${i}`);
    const joined = patterns.join(',');
    expect(joined.length).toBeLessThanOrEqual(RESOLVER_INDEX_PATTERN_MAX_LENGTH);

    const normalized = normalizeResolverIndexPatterns([joined]);

    expect(normalized.length).toBeLessThanOrEqual(RESOLVER_INDICES_MAX_SIZE);
    expect(normalized.join(',').split(',')).toEqual(patterns);
    for (const entry of normalized) {
      expect(entry.length).toBeLessThanOrEqual(RESOLVER_INDEX_PATTERN_MAX_LENGTH);
    }
  });

  it('packs across multiple entries when patterns exceed one entry length', () => {
    // "index-pattern-000" is 16 chars; 110 joined with commas exceed one 1257-char entry.
    const patterns = Array.from(
      { length: 110 },
      (_, i) => `index-pattern-${String(i).padStart(3, '0')}`
    );
    expect(patterns.join(',').length).toBeGreaterThan(RESOLVER_INDEX_PATTERN_MAX_LENGTH);

    const normalized = normalizeResolverIndexPatterns([patterns.join(',')]);

    expect(normalized.length).toBeGreaterThan(1);
    expect(normalized.length).toBeLessThanOrEqual(RESOLVER_INDICES_MAX_SIZE);
    expect(normalized.join(',').split(',')).toEqual(patterns);
    for (const entry of normalized) {
      expect(entry.length).toBeLessThanOrEqual(RESOLVER_INDEX_PATTERN_MAX_LENGTH);
    }
  });
});
