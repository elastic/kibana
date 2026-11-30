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
  OVERLAP_WINDOW_MINUTES,
  PRE_FETCH_STUCK_ADVANCE_LAG_MS,
  TICK_BACKOFF_BASE_MS,
  TICK_BACKOFF_MAX_MS,
  TICK_DEADLINE_MARGIN_MS,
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
