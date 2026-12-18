/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrendBucket } from './search_responses';
import type { SessionsTrend } from './sessions_trend';
import { toOverview, toTrend } from './to_overview';

const bucket = (key: number): TrendBucket => ({
  key,
  doc_count: 10,
  weight: { value: 10 },
  loadTime: { values: [] },
});

const sessionsTrend = (
  key: number,
  counts: { good: number; tolerating: number; frustrated: number }
): SessionsTrend => ({
  buckets: [
    {
      ...bucket(key),
      experience: {
        buckets: {
          good: { doc_count: counts.good, weight: { value: counts.good } },
          tolerating: { doc_count: counts.tolerating, weight: { value: counts.tolerating } },
          frustrated: { doc_count: counts.frustrated, weight: { value: counts.frustrated } },
        },
      },
    },
  ],
  loadTime: { values: [] },
  eventRanges: [],
  minimums: new Map(),
});

describe('toTrend', () => {
  it("scores each bucket's sessions as their Session Apdex", () => {
    const trend = toTrend([bucket(0)], sessionsTrend(0, { good: 6, tolerating: 2, frustrated: 2 }));

    // (6 + 2 / 2) / 10
    expect(trend[0].experienceScore).toBeCloseTo(0.7);
  });

  it('leaves a gap, not 0 or 1, in a bucket without a rated session', () => {
    const trend = toTrend([bucket(0)], sessionsTrend(0, { good: 0, tolerating: 0, frustrated: 0 }));

    expect(trend[0].experienceScore).toBeNull();
  });

  it('has no Session Apdex without session summaries', () => {
    expect(toTrend([bucket(0)])[0].experienceScore).toBeNull();
  });

  it('keeps the score of the sessions in a bucket whose page loads come from the events', () => {
    const [point] = toTrend(
      [{ ...bucket(0), weight: { value: 3 } }],
      sessionsTrend(0, { good: 1, tolerating: 0, frustrated: 1 })
    );

    expect(point).toMatchObject({ pageLoads: 3, experienceScore: 0.5 });
  });
});

describe('toOverview', () => {
  const HISTOGRAM = { interval: { value: 1, unit: 's' as const }, start: 0, end: 1000 };

  it('returns the target the trend was computed with', () => {
    const threshold = { thresholdMs: 2000, isDefault: false };

    const overview = toOverview('shop', 75, HISTOGRAM, undefined, undefined, undefined, threshold);

    expect(overview.apdexThreshold).toEqual(threshold);
  });

  it('scores the trend from the summaries when there are no event aggregations, e.g. their index gone', () => {
    const scored = sessionsTrend(0, { good: 8, tolerating: 2, frustrated: 0 });

    const overview = toOverview(
      'shop',
      75,
      HISTOGRAM,
      undefined,
      undefined,
      undefined,
      undefined,
      scored
    );

    // (8 + 2 / 2) / 10
    expect(overview.trend).toEqual([
      { timestamp: 0, pageLoads: 10, loadTimePercentileMs: null, experienceScore: 0.9 },
    ]);
    expect(overview.trendFromSummaries).toBe(true);
  });
});
