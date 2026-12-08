/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_PARALLEL_MAX_CONCURRENCY } from '@kbn/workflows';
import {
  DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
  DEFAULT_TRANSCRIPTS_READ_TOKENS,
} from '../../common/step_types/dreaming_memory';
import { MAX_SESSION_TRANSCRIPTS_BATCHES } from '../../common/step_types/read_session_transcripts';
import { DRAIN_MAX_PAGES, modelTraceDreamingThroughput } from './throughput_model';

const defaults = {
  concurrency: 4,
  runTimeoutMinutes: 30,
  batchLatencySeconds: 90,
  batchTokens: DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
  pageTokens: DEFAULT_TRANSCRIPTS_READ_TOKENS,
};

describe('modelTraceDreamingThroughput', () => {
  it('models the shipped defaults as 12 batches in 3 waves and 5 pages per run', () => {
    expect(modelTraceDreamingThroughput(defaults)).toMatchObject({
      batchesPerPage: 12,
      wavesPerPage: 3,
      pageSeconds: 270,
      pagesPerRun: 5,
      runSeconds: 1350,
      fitsTimeout: true,
      fitsBatchTimeout: true,
      tokensPerRun: 3_000_000,
      batchesInFlight: 4,
    });
  });

  it('takes the drain budget from its own setting, not from the run timeout', () => {
    const longer = modelTraceDreamingThroughput({ ...defaults, runTimeoutMinutes: 60 });
    expect(longer.pagesPerRun).toBe(5);
    const shorter = modelTraceDreamingThroughput({ ...defaults, drainBudgetSeconds: 720 });
    expect(shorter.pagesPerRun).toBe(2);
  });

  it('stops at the page cap of the drain loop', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      pageTokens: 50_000,
      batchLatencySeconds: 1,
    });
    expect(result.pagesPerRun).toBe(DRAIN_MAX_PAGES);
  });

  it('processes nothing when a batch overruns the batch workflow timeout', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 12,
      batchLatencySeconds: 1600,
    });
    expect(result.fitsTimeout).toBe(true);
    expect(result.fitsBatchTimeout).toBe(false);
    expect(result.tokensPerRun).toBe(0);
  });

  it('stops draining when the next page would reach the drain budget', () => {
    // A 480s page: after 2 pages the projected end (960 + 480) reaches the 1440s budget.
    const result = modelTraceDreamingThroughput({ ...defaults, batchLatencySeconds: 160 });
    expect(result).toMatchObject({ pageSeconds: 480, pagesPerRun: 2, runSeconds: 960 });
  });

  it('reads one page when a page alone is over the drain budget but within the timeout', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, batchLatencySeconds: 500 });
    expect(result).toMatchObject({
      pageSeconds: 1500,
      pagesPerRun: 1,
      fitsTimeout: true,
      tokensPerRun: 600_000,
    });
  });

  it('processes nothing when a page overruns the run timeout', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, batchLatencySeconds: 700 });
    expect(result.fitsTimeout).toBe(false);
    expect(result.tokensPerRun).toBe(0);
  });

  it('adds the time a page spends outside its batches', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, pageOverheadSeconds: 30 });
    expect(result.pageSeconds).toBe(300);
    expect(result.pagesPerRun).toBe(4);
  });

  it('caps the page fan-out and the concurrency at the engine limits', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 50,
      pageTokens: 10_000_000,
    });
    expect(result.batchesPerPage).toBe(MAX_SESSION_TRANSCRIPTS_BATCHES);
    expect(result.wavesPerPage).toBe(
      Math.ceil(MAX_SESSION_TRANSCRIPTS_BATCHES / DEFAULT_PARALLEL_MAX_CONCURRENCY)
    );
    expect(result.batchesInFlight).toBe(DEFAULT_PARALLEL_MAX_CONCURRENCY);
    expect(result.peakTokensPerMinute).toBe(DEFAULT_PARALLEL_MAX_CONCURRENCY * 50_000);
  });

  it("counts a batch's whole input in the minute it starts, not spread over its latency", () => {
    const result = modelTraceDreamingThroughput(defaults);
    expect(result.peakTokensPerMinute).toBe(200_000);
    expect(result.sustainedTokensPerMinute).toBeCloseTo(133_333, -2);
  });

  it('starts batches again within the minute when they take less than a minute', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, batchLatencySeconds: 30 });
    expect(result.peakTokensPerMinute).toBe(400_000);
  });

  it('counts whole starts in a minute, so 45s batches start twice', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      pageTokens: 100_000,
      batchLatencySeconds: 45,
      connectorTokensPerMinute: 150_000,
    });
    expect(result.peakTokensPerMinute).toBe(200_000);
    expect(result.withinConnectorRate).toBe(false);
    expect(result.maxConcurrencyWithinRate).toBe(1);
  });

  it('does not count more batches in flight than a page holds', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, pageTokens: 100_000 });
    expect(result.batchesInFlight).toBe(2);
    expect(result.peakTokensPerMinute).toBe(100_000);
  });

  it('flags a connector rate the batches exceed and finds the concurrency that fits it', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, connectorTokensPerMinute: 100_000 });
    expect(result.withinConnectorRate).toBe(false);
    expect(result.maxConcurrencyWithinRate).toBe(2);
  });

  it('accepts any rate when the connector rate is unknown', () => {
    const result = modelTraceDreamingThroughput(defaults);
    expect(result.withinConnectorRate).toBe(true);
    expect(result.maxConcurrencyWithinRate).toBeUndefined();
  });

  it('reports 0 when one batch at a time already exceeds the connector rate', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, connectorTokensPerMinute: 10_000 });
    expect(result.maxConcurrencyWithinRate).toBe(0);
  });
});
