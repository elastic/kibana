/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** How often the collector refreshes memory peaks during a run. */
export const STEP_IO_METRICS_SAMPLE_INTERVAL_MS = 100;

/**
 * Per-execution Step IO metrics. Flat scalars suitable for terminal telemetry;
 * units are bytes and milliseconds only.
 */
export interface StepIoMetricsReport {
  writes: number;
  reads: number;
  /** Satisfied from pendingIo / inFlightIo (not yet left the write pipeline). */
  liveHits: number;
  /** Satisfied from the LRU after the write left pending/inFlight. */
  cacheHits: number;
  /** `(liveHits + cacheHits) / reads`, or `0` when there were no reads. */
  hitRate: number;
  /** Count of IO document ids requested from Elasticsearch while rehydrating. */
  esFetches: number;
  /** Count of `getByIds` round trips used for rehydration. */
  esFetchCalls: number;
  /** Sum of `getByIds` wall times in milliseconds. */
  esFetchTotalMs: number;
  /** Slowest `getByIds` wall time in milliseconds; `0` when none ran. */
  esFetchMaxMs: number;
  /** Mean `getByIds` wall time; derived from total/calls for logs. */
  esFetchAverageMs: number;
  /**
   * Milliseconds this task spent inside step IO rehydration.
   * Each rehydration runs to completion before the execution continues, so the
   * sum is the delay rehydration added.
   */
  rehydrationTotalMs: number;
  /** Entries removed from the LRU by byte-budget pressure during this run. */
  cacheEvictions: number;
  /**
   * Sized payloads refused by `limits.maxAdmitBytes` or `limits.maxCacheBytes`
   * (never entered the LRU).
   */
  admitRejected: number;
  /**
   * Largest single input/output payload observed this run; `0` when none sized.
   * Independent of `limits` — often below the admit ceiling when all payloads fit.
   */
  largestPayloadBytes: number;
  cachePeakBytes: number;
  cachePeakEntries: number;
  livePeakBytes: number;
  livePeakEntries: number;
  /** Peak unique payloads across live + cache (keyed by IO document id). */
  residentPeakBytes: number;
  residentPeakEntries: number;
  /** Configured eviction ceilings for this run (not observed peaks). */
  limits: {
    /** LRU byte budget (`eviction.maxCacheSize`); `Infinity` when unbounded. */
    maxCacheBytes: number;
    /**
     * Per-entry admit ceiling (`eviction.minPayloadSize`);
     * payloads larger than this never enter the LRU. `Infinity` when unbounded.
     */
    maxAdmitBytes: number;
  };
}

export interface StepIoMemorySnapshot {
  cacheBytes: number;
  cacheEntries: number;
  liveBytes: number;
  liveEntries: number;
  residentBytes: number;
  residentEntries: number;
  /** Cumulative LRU pressure evictions for this cache instance. */
  evictions: number;
}

export type StepIoMemorySnapshotSource = () => StepIoMemorySnapshot;

export interface StepIoMetricsCollectorLimits {
  maxCacheBytes: number;
  maxAdmitBytes: number;
}

/**
 * In-memory profiling counters and peak memory for one StepIoService lifetime.
 * Start observing at construction; call {@link finish} once when the task ends.
 */
export class StepIoMetricsCollector {
  private writes = 0;
  private reads = 0;
  private liveHits = 0;
  private cacheHits = 0;
  private esFetches = 0;
  private esFetchCalls = 0;
  private esFetchTotalMs = 0;
  private esFetchMaxMs = 0;
  private rehydrationTotalMs = 0;
  private largestPayloadBytes = 0;
  private admitRejected = 0;
  private cachePeakBytes = 0;
  private cachePeakEntries = 0;
  private livePeakBytes = 0;
  private livePeakEntries = 0;
  private residentPeakBytes = 0;
  private residentPeakEntries = 0;
  private cacheEvictions = 0;
  private interval: ReturnType<typeof setInterval> | undefined;
  private finishedReport: StepIoMetricsReport | undefined;

  constructor(
    private readonly getSnapshot: StepIoMemorySnapshotSource,
    private readonly limits: StepIoMetricsCollectorLimits
  ) {
    this.observeMemory();
    this.interval = setInterval(() => {
      this.observeMemory();
    }, STEP_IO_METRICS_SAMPLE_INTERVAL_MS);
    this.interval.unref?.();
  }

  public recordWrite(sizeBytes?: number): void {
    this.writes += 1;
    this.recordPayloadSize(sizeBytes);
  }

  public recordRead(): void {
    this.reads += 1;
  }

  public recordLiveHit(): void {
    this.liveHits += 1;
  }

  public recordCacheHit(): void {
    this.cacheHits += 1;
  }

  public recordAdmitRejected(): void {
    this.admitRejected += 1;
  }

  /** Tracks the largest measured payload size seen (writes or rehydrated docs). */
  public recordPayloadSize(sizeBytes: number | undefined): void {
    if (sizeBytes === undefined || !Number.isFinite(sizeBytes) || sizeBytes < 0) {
      return;
    }
    if (sizeBytes > this.largestPayloadBytes) {
      this.largestPayloadBytes = sizeBytes;
    }
  }

  /**
   * Records one rehydration `getByIds` call: how many ids were requested and
   * how long the round trip took.
   */
  public recordEsFetch(idCount: number, durationMs: number): void {
    this.esFetchCalls += 1;
    if (idCount > 0) {
      this.esFetches += idCount;
    }
    if (Number.isFinite(durationMs) && durationMs > 0) {
      this.esFetchTotalMs += durationMs;
      if (durationMs > this.esFetchMaxMs) {
        this.esFetchMaxMs = durationMs;
      }
    }
  }

  /**
   * Adds one synchronous rehydration. Durations do not overlap: the execution
   * waits for each one before it continues.
   */
  public recordRehydration(durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs > 0) {
      this.rehydrationTotalMs += durationMs;
    }
  }

  /** Refreshes memory peaks from the current live + cache snapshot. */
  public observeMemory(): void {
    const snapshot = this.getSnapshot();
    this.cacheEvictions = snapshot.evictions;
    if (snapshot.cacheBytes > this.cachePeakBytes) {
      this.cachePeakBytes = snapshot.cacheBytes;
    }
    if (snapshot.cacheEntries > this.cachePeakEntries) {
      this.cachePeakEntries = snapshot.cacheEntries;
    }
    if (snapshot.liveBytes > this.livePeakBytes) {
      this.livePeakBytes = snapshot.liveBytes;
    }
    if (snapshot.liveEntries > this.livePeakEntries) {
      this.livePeakEntries = snapshot.liveEntries;
    }
    if (snapshot.residentBytes > this.residentPeakBytes) {
      this.residentPeakBytes = snapshot.residentBytes;
    }
    if (snapshot.residentEntries > this.residentPeakEntries) {
      this.residentPeakEntries = snapshot.residentEntries;
    }
  }

  /**
   * Stops sampling and returns the report. Safe to call more than once; later
   * calls return the same finished snapshot without resampling.
   */
  public finish(): StepIoMetricsReport {
    if (this.finishedReport) {
      return this.finishedReport;
    }
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    this.observeMemory();
    this.finishedReport = this.buildReport();
    console.log('finishedReport', this.finishedReport);
    return this.finishedReport;
  }

  private buildReport(): StepIoMetricsReport {
    const memoryHits = this.liveHits + this.cacheHits;
    return {
      writes: this.writes,
      reads: this.reads,
      liveHits: this.liveHits,
      cacheHits: this.cacheHits,
      hitRate: this.reads > 0 ? memoryHits / this.reads : 0,
      esFetches: this.esFetches,
      esFetchCalls: this.esFetchCalls,
      esFetchTotalMs: this.esFetchTotalMs,
      esFetchMaxMs: this.esFetchMaxMs,
      esFetchAverageMs: this.esFetchCalls > 0 ? this.esFetchTotalMs / this.esFetchCalls : 0,
      rehydrationTotalMs: this.rehydrationTotalMs,
      cacheEvictions: this.cacheEvictions,
      admitRejected: this.admitRejected,
      largestPayloadBytes: this.largestPayloadBytes,
      cachePeakBytes: this.cachePeakBytes,
      cachePeakEntries: this.cachePeakEntries,
      livePeakBytes: this.livePeakBytes,
      livePeakEntries: this.livePeakEntries,
      residentPeakBytes: this.residentPeakBytes,
      residentPeakEntries: this.residentPeakEntries,
      limits: {
        maxCacheBytes: this.limits.maxCacheBytes,
        maxAdmitBytes: this.limits.maxAdmitBytes,
      },
    };
  }
}
