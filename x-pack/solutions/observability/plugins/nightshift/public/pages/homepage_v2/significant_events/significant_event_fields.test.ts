/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatRelativeTime, summarizeSources } from './significant_event_fields';

describe('summarizeSources', () => {
  it('lists up to two titles and counts the rest', () => {
    expect(summarizeSources([])).toBe('');
    expect(summarizeSources(['A', 'B'])).toBe('A, B');
    expect(summarizeSources(['A', 'B', 'C', 'D'])).toBe('A, B +2');
  });

  it('ignores duplicate titles', () => {
    expect(summarizeSources(['A', 'A', 'B'])).toBe('A, B');
  });
});

describe('formatRelativeTime', () => {
  it('is empty for a missing or invalid date', () => {
    expect(formatRelativeTime(undefined)).toBe('');
    expect(formatRelativeTime('not a date')).toBe('');
  });

  it('is relative for a valid date', () => {
    expect(formatRelativeTime(new Date(Date.now() - 5 * 60_000).toISOString())).toBe(
      '5 minutes ago'
    );
  });
});
