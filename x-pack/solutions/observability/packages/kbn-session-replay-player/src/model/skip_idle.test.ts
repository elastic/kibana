/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { skipIdleTargetMs } from './skip_idle';

const ranges = [
  { startMs: 2_000, endMs: 12_000 },
  { startMs: 20_000, endMs: 30_000 },
];

const target = (
  offsetMs: number,
  overrides: Partial<Parameters<typeof skipIdleTargetMs>[0]> = {}
) =>
  skipIdleTargetMs({ ranges, offsetMs, durationMs: 30_000, isLoadingComplete: true, ...overrides });

describe('skipIdleTargetMs', () => {
  it('jumps to the end of the inactive stretch the playhead is in', () => {
    expect(target(2_000)).toBe(12_000);
    expect(target(7_500)).toBe(12_000);
    expect(target(25_000)).toBe(30_000);
  });

  it('does not move while the playhead is active', () => {
    expect(target(1_999)).toBeUndefined();
    expect(target(12_000)).toBeUndefined();
    expect(target(15_000)).toBeUndefined();
  });

  it('waits when the stretch runs to the end of what has loaded and more is coming', () => {
    expect(target(25_000, { isLoadingComplete: false })).toBeUndefined();
  });

  it('still skips a stretch that ends before the end of what has loaded while more is coming', () => {
    expect(target(5_000, { isLoadingComplete: false })).toBe(12_000);
  });

  it('returns nothing without ranges', () => {
    expect(target(5_000, { ranges: [] })).toBeUndefined();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns nothing for an invalid offset (%s)',
    (offsetMs) => {
      expect(target(offsetMs)).toBeUndefined();
    }
  );
});
