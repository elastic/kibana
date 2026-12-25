/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  STEP_IO_METRICS_SAMPLE_INTERVAL_MS,
  StepIoMetricsCollector,
} from '../step_io_metrics_collector';

describe('StepIoMetricsCollector', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('records counters, peaks, and config limits', () => {
    const snapshot = {
      cacheBytes: 0,
      cacheEntries: 0,
      liveBytes: 0,
      liveEntries: 0,
      residentBytes: 0,
      residentEntries: 0,
      evictions: 0,
    };
    const collector = new StepIoMetricsCollector(() => ({ ...snapshot }), {
      maxCacheBytes: 64 * 1024,
      maxAdmitBytes: 10 * 1024,
    });

    collector.recordWrite(100);
    collector.recordWrite(4096);
    collector.recordRead();
    collector.recordRead();
    collector.recordLiveHit();
    collector.recordCacheHit();
    collector.recordAdmitRejected();
    collector.recordPayloadSize(2048);
    collector.recordEsFetch(2, 10);
    collector.recordEsFetch(1, 30);
    collector.recordRehydration(12);
    collector.recordRehydration(8);
    collector.recordRehydration(0);

    snapshot.cacheBytes = 2048;
    snapshot.cacheEntries = 2;
    snapshot.liveBytes = 512;
    snapshot.liveEntries = 1;
    snapshot.residentBytes = 2300;
    snapshot.residentEntries = 2;
    snapshot.evictions = 4;
    jest.advanceTimersByTime(STEP_IO_METRICS_SAMPLE_INTERVAL_MS);

    const report = collector.finish();

    expect(report.writes).toBe(2);
    expect(report.reads).toBe(2);
    expect(report.liveHits).toBe(1);
    expect(report.cacheHits).toBe(1);
    expect(report.hitRate).toBe(1);
    expect(report.esFetches).toBe(3);
    expect(report.esFetchCalls).toBe(2);
    expect(report.esFetchTotalMs).toBe(40);
    expect(report.esFetchMaxMs).toBe(30);
    expect(report.esFetchAverageMs).toBe(20);
    expect(report.rehydrationTotalMs).toBe(20);
    expect(report.cacheEvictions).toBe(4);
    expect(report.admitRejected).toBe(1);
    expect(report.largestPayloadBytes).toBe(4096);
    expect(report.cachePeakBytes).toBe(2048);
    expect(report.cachePeakEntries).toBe(2);
    expect(report.livePeakBytes).toBe(512);
    expect(report.livePeakEntries).toBe(1);
    expect(report.residentPeakBytes).toBe(2300);
    expect(report.residentPeakEntries).toBe(2);
    expect(report.limits).toEqual({
      maxCacheBytes: 64 * 1024,
      maxAdmitBytes: 10 * 1024,
    });
  });

  it('is idempotent on finish', () => {
    const collector = new StepIoMetricsCollector(
      () => ({
        cacheBytes: 10,
        cacheEntries: 1,
        liveBytes: 0,
        liveEntries: 0,
        residentBytes: 10,
        residentEntries: 1,
        evictions: 0,
      }),
      { maxCacheBytes: Infinity, maxAdmitBytes: Infinity }
    );
    const first = collector.finish();
    collector.recordWrite();
    jest.advanceTimersByTime(STEP_IO_METRICS_SAMPLE_INTERVAL_MS * 5);
    const second = collector.finish();

    expect(second).toEqual(first);
    expect(second.writes).toBe(0);
  });
});
