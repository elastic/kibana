/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsErrorGroupRow } from './errors_query';
import { toHasMoreErrors, toJsErrors, toJsErrorSummary } from './to_js_errors';

const row = (overrides: Partial<JsErrorGroupRow> = {}): JsErrorGroupRow => ({
  fingerprint: 'fingerprint',
  events: 1,
  last_seen: '1970-01-01T00:00:05.000Z',
  ...overrides,
});

describe('toJsErrorSummary', () => {
  it.each([
    [10, 0, 10, 0],
    [0, 20, 0, 20],
    [0, 0, 3, 4],
  ])(
    'uses one page view source for %i current and %i previous navigations',
    (now, then, current, previous) => {
      const summary = toJsErrorSummary([
        { is_current: true, total: 1, nav_views: now, load_views: 3 },
        { is_current: false, total: 2, nav_views: then, load_views: 4 },
      ]);
      expect(summary.current.pageViews).toBe(current);
      expect(summary.previous.pageViews).toBe(previous);
    }
  );

  it('uses the first observed versions as the baseline without previous version data', () => {
    const baseline = { is_current: true, app_version: '1', first_seen: '2026-12-13T19:35:00.000Z' };
    expect(toJsErrorSummary([baseline]).releases).toBeUndefined();
    const { releases } = toJsErrorSummary([
      { ...baseline, app_version: '4', first_seen: '2026-12-13T19:55:00.000Z' },
      baseline,
      { ...baseline, app_version: '2' },
      { ...baseline, app_version: '3', first_seen: '2026-12-13T19:45:00.000Z' },
    ]);
    expect(releases).toEqual([
      { version: '3', firstSeen: '2026-12-13T19:45:00.000Z' },
      { version: '4', firstSeen: '2026-12-13T19:55:00.000Z' },
    ]);
  });

  it('rounds extrapolated counts from mixed sampling rates', () => {
    const summary = toJsErrorSummary([
      {
        is_current: true,
        total: 13.4,
        sessions: 6.6,
        total_sessions: 40.4,
        nav_views: 120.6,
        bucket_0: 5.5,
      },
      { is_current: true, groups: 3 },
      { is_current: false, total: 9.6, sessions: 4.2, total_sessions: 35.8, nav_views: 99.4 },
      { is_current: false, groups: 2 },
    ]);

    expect(summary.current).toEqual({
      total: 13,
      groups: 3,
      sessions: 7,
      totalSessions: 40,
      pageViews: 121,
    });
    expect(summary.previous).toEqual({
      total: 10,
      groups: 2,
      sessions: 4,
      totalSessions: 36,
      pageViews: 99,
    });
    expect(summary.histogram[0]).toBe(6);

    const [group] = toJsErrors([
      row({
        events: 13.4,
        sessions: 6.6,
        previous_count: 9.6,
        bucket_0: 5.5,
      }),
    ]);
    expect(group).toMatchObject({ count: 13, sessions: 7, previousCount: 10 });
    expect(group.histogram[0]).toBe(6);
  });
});

describe('toJsErrors', () => {
  it('returns no groups without rows', () => {
    expect(toJsErrors([])).toEqual([]);
  });

  it('maps each group, in the order of the query', () => {
    const errors = toJsErrors([
      row({
        fingerprint: 'a',
        events: 4,
        last_seen: '1970-01-01T00:00:07.000Z',
        type: 'TypeError',
        message: 'x is undefined',
        stacktrace: 'TypeError: x is undefined\n    at a.js:1:1',
        bucket_0: 3,
        bucket_23: 1,
      }),
      row({ fingerprint: 'b', events: 3, last_seen: '1970-01-01T00:00:05.000Z' }),
    ]);

    expect(errors).toEqual([
      {
        fingerprint: 'a',
        type: 'TypeError',
        stacktrace: 'TypeError: x is undefined\n    at a.js:1:1',
        message: 'x is undefined',
        count: 4,
        lastSeen: new Date(7000).toISOString(),
        histogram: [3, ...Array(22).fill(0), 1],
      },
      {
        fingerprint: 'b',
        type: null,
        stacktrace: null,
        message: null,
        count: 3,
        lastSeen: new Date(5000).toISOString(),
        histogram: Array(24).fill(0),
      },
    ]);
  });

  it('reads a bucket the row has no count for, or a null one, as none', () => {
    const [{ histogram }] = toJsErrors([row({ bucket_5: 2, bucket_6: null })]);

    expect(histogram).toEqual(Array.from({ length: 24 }, (_, index) => (index === 5 ? 2 : 0)));
  });

  it('reads an empty or missing type, message and stack trace as none', () => {
    expect(toJsErrors([row({ type: '', message: null, stacktrace: '' })])).toEqual([
      expect.objectContaining({ type: null, message: null, stacktrace: null }),
    ]);
  });

  it('lists as many groups as the tab does, and tells that more were left out', () => {
    const rows = Array.from({ length: 101 }, (_, index) => row({ fingerprint: `group-${index}` }));

    expect(toJsErrors(rows)).toHaveLength(100);
    expect(toHasMoreErrors(rows)).toBe(true);
    expect(toHasMoreErrors(rows.slice(0, 100))).toBe(false);
    expect(toHasMoreErrors([])).toBe(false);
  });
});
