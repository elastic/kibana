/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrendBucket } from './search_responses';
import { toOverview, toTrend } from './to_overview';

const bucket = (
  key: number,
  counts: { satisfied: number; tolerating: number; frustrated: number }
): TrendBucket => ({
  key,
  doc_count: counts.satisfied + counts.tolerating + counts.frustrated,
  weight: { value: 10 },
  loadTime: { values: [] },
  apdex: {
    buckets: {
      satisfied: { doc_count: counts.satisfied },
      tolerating: { doc_count: counts.tolerating },
      frustrated: { doc_count: counts.frustrated },
    },
  },
});

describe('toTrend', () => {
  it('maps the counts of each bucket to its Apdex score', () => {
    const trend = toTrend([bucket(0, { satisfied: 6, tolerating: 2, frustrated: 2 })]);

    // (6 + 2 / 2) / 10
    expect(trend[0].apdex).toBeCloseTo(0.7);
  });

  it('leaves a gap, not 0 or 1, in a bucket without a timed page load', () => {
    const trend = toTrend([bucket(0, { satisfied: 0, tolerating: 0, frustrated: 0 })]);

    expect(trend[0].apdex).toBeNull();
  });

  it('does not weight the counts by the sampling of the sessions', () => {
    const [point] = toTrend([bucket(0, { satisfied: 1, tolerating: 0, frustrated: 1 })]);

    expect(point.apdex).toBe(0.5);
  });
});

describe('toOverview', () => {
  const HISTOGRAM = { interval: { value: 1, unit: 's' as const }, start: 0, end: 1000 };

  it('returns the target the trend was computed with', () => {
    const threshold = { thresholdMs: 2000, isDefault: false };

    const overview = toOverview('shop', 75, HISTOGRAM, undefined, undefined, undefined, threshold);

    expect(overview.apdexThreshold).toEqual(threshold);
  });
});
