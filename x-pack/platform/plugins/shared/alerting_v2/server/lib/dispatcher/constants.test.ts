/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DISPATCH_CHUNK_SIZE,
  MAX_STALENESS_HORIZON_HOURS,
  MAX_STALENESS_HORIZON_MS,
  MAX_WINDOW_MINUTES,
  MAX_WINDOW_SHRINK_LEVEL,
  OVERLAP_WINDOW_MINUTES,
  PRE_FETCH_STUCK_ADVANCE_LAG_MS,
  TICK_BACKOFF_BASE_MS,
  TICK_BACKOFF_MAX_MS,
  TICK_DEADLINE_MARGIN_MS,
  TRANSIENT_STREAK_GAP_MS,
  getScanWindowMs,
  getTickBackoffMs,
  getTickDeadlineMs,
} from './constants';
import { parseDurationToMs } from '../duration';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import { ESQL_QUERY_ROW_LIMIT } from './queries';

describe('dispatcher constants invariants', () => {
  it('MAX_WINDOW_MINUTES is strictly greater than OVERLAP_WINDOW_MINUTES (forward-progress guarantee)', () => {
    expect(MAX_WINDOW_MINUTES).toBeGreaterThan(OVERLAP_WINDOW_MINUTES);
  });

  it('MAX_STALENESS_HORIZON_MS equals 24h and exceeds PRE_FETCH_STUCK_ADVANCE_LAG_MS', () => {
    expect(MAX_STALENESS_HORIZON_HOURS).toBe(24);
    expect(MAX_STALENESS_HORIZON_MS).toBe(86_400_000);
    expect(MAX_STALENESS_HORIZON_MS).toBeGreaterThan(PRE_FETCH_STUCK_ADVANCE_LAG_MS);
  });

  it('TRANSIENT_STREAK_GAP_MS exceeds the max tick backoff and stays below the staleness horizon', () => {
    expect(TRANSIENT_STREAK_GAP_MS).toBe(15 * 60_000);
    expect(TRANSIENT_STREAK_GAP_MS).toBeGreaterThan(TICK_BACKOFF_MAX_MS);
    expect(TRANSIENT_STREAK_GAP_MS).toBeLessThan(MAX_STALENESS_HORIZON_MS);
  });

  it.each(['1m', '5m'])(
    'getTickDeadlineMs(%s) stops the tick 15s before the task timeout',
    (timeout) => {
      expect(getTickDeadlineMs(timeout)).toBe(parseDurationToMs(timeout) - TICK_DEADLINE_MARGIN_MS);
      expect(TICK_DEADLINE_MARGIN_MS).toBe(15_000);
    }
  );

  it.each([
    [Number.NaN, 0],
    [Number.NEGATIVE_INFINITY, 0],
    [-1, 0],
    [0, 0],
    [1, 10_000],
    [2, 20_000],
    [3, 40_000],
    [4, 60_000],
    [10, 60_000],
    [1_500, 60_000],
    [Number.POSITIVE_INFINITY, 60_000],
  ])('getTickBackoffMs(%s) returns %ims', (backoffTicks, expectedMs) => {
    expect(TICK_BACKOFF_BASE_MS).toBe(5_000);
    expect(TICK_BACKOFF_MAX_MS).toBe(60_000);
    expect(getTickBackoffMs(backoffTicks)).toBe(expectedMs);
  });

  it.each([
    [0, 600_000, 900_000],
    [1, 300_000, 450_000],
    [2, 150_000, 225_000],
    [3, 75_000, 112_500],
    [4, 37_500, 56_250],
    [5, 18_750, 28_125],
  ])(
    'getScanWindowMs(%i) returns overlap %ims and span %ims',
    (windowShrinkLevel, overlapMs, spanMs) => {
      expect(getScanWindowMs(windowShrinkLevel)).toEqual({ overlapMs, spanMs });
    }
  );

  it('keeps forward progress (span > overlap) and whole milliseconds at every shrink level', () => {
    for (let level = 0; level <= MAX_WINDOW_SHRINK_LEVEL; level++) {
      const { overlapMs, spanMs } = getScanWindowMs(level);
      expect(spanMs).toBeGreaterThan(overlapMs);
      expect(Number.isInteger(overlapMs)).toBe(true);
      expect(Number.isInteger(spanMs)).toBe(true);
    }
  });

  it('DISPATCH_CHUNK_SIZE is 250', () => {
    expect(DISPATCH_CHUNK_SIZE).toBe(250);
  });

  it('ESQL_QUERY_ROW_LIMIT does not exceed the ES|QL maximum LIMIT of 10 000', () => {
    expect(ESQL_QUERY_ROW_LIMIT).toBeLessThanOrEqual(10_000);
  });

  it('exposes DISPATCHER_WATERMARK_STALENESS_SKIPPED in ALERTING_LOG_CODES', () => {
    expect(ALERTING_LOG_CODES.DISPATCHER_WATERMARK_STALENESS_SKIPPED).toBe(
      'DISPATCHER_WATERMARK_STALENESS_SKIPPED'
    );
  });
});
