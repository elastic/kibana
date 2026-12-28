/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import datemath from '@kbn/datemath';

import { getParsedDate } from '.';

describe('getParsedDate', () => {
  it('returns absolute dates unchanged', () => {
    expect(getParsedDate('2026-12-14T10:00:00.000Z')).toBe('2026-12-14T10:00:00.000Z');
  });

  it('resolves a date math expression to an ISO timestamp', () => {
    expect(getParsedDate('now/d')).toBe(datemath.parse('now/d')?.toISOString());
  });

  it('rounds up to the end of the period when roundUp is true, so a now/d range is not empty', () => {
    const start = getParsedDate('now/d');
    const end = getParsedDate('now/d', true);

    expect(end).toBe(datemath.parse('now/d', { roundUp: true })?.toISOString());
    expect(new Date(end).getTime()).toBeGreaterThan(new Date(start).getTime());
  });

  it('returns the input when it cannot be parsed', () => {
    expect(getParsedDate('now/nonsense')).toBe('now/nonsense');
  });
});
