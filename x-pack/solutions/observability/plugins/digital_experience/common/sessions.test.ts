/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PAGE_PATH_CASES } from './page_path_cases';
import {
  sessionsIndexFor,
  toPagePath,
  validateSessionsConcurrency,
  validateSessionsFrequency,
} from './sessions';

describe('toPagePath', () => {
  it.each(PAGE_PATH_CASES)('labels %p as %p', (raw, page) => {
    expect(toPagePath(raw)).toBe(page);
  });
});

describe('validateSessionsFrequency', () => {
  it.each(['1s', '30s', '1m', '90s', '15m', '1h', '3600s'])('accepts %s', (frequency) => {
    expect(validateSessionsFrequency(frequency)).toBeUndefined();
  });

  it.each(['0m', '2h', '61m', '1d', '5 m', 'fast', ''])('rejects %p', (frequency) => {
    expect(validateSessionsFrequency(frequency)).toEqual(expect.any(String));
  });
});

describe('validateSessionsConcurrency', () => {
  it.each([1, 2, 4])('accepts %s', (concurrency) => {
    expect(validateSessionsConcurrency(concurrency)).toBeUndefined();
  });

  it.each([0, 5, 1.5, NaN])('rejects %s', (concurrency) => {
    expect(validateSessionsConcurrency(concurrency)).toEqual(expect.any(String));
  });
});

describe('sessionsIndexFor', () => {
  const BASE = 'digital-experience-sessions-browser-1';

  it.each([
    ['a Monday', '2026-11-30T00:00:00.000Z', '2026.11.30'],
    ['midweek', '2026-12-03T14:12:00.000Z', '2026.11.30'],
    ['the Sunday that ends the week', '2026-12-06T23:59:59.999Z', '2026.11.30'],
    ['the next Monday', '2026-12-07T00:00:00.000Z', '2026.12.07'],
  ])('puts %s in its week', (_name, startTime, week) => {
    expect(sessionsIndexFor(BASE, startTime)).toBe(`${BASE}-${week}`);
  });

  // The start is the earliest event seen, so the same session always lands on the same index.
  it('is the same for every time in a week', () => {
    const monday = Date.parse('2026-11-30T00:00:00.000Z');
    const names = new Set(
      Array.from({ length: 7 }, (_, day) => sessionsIndexFor(BASE, monday + day * 86_400_000))
    );

    expect(names).toEqual(new Set([`${BASE}-2026.11.30`]));
  });

  it('pads months and days, so the names sort as the weeks run', () => {
    expect(sessionsIndexFor(BASE, '2026-01-05T00:00:00.000Z')).toBe(`${BASE}-2026.01.05`);
  });
});
