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
import {
  DEFAULT_TASK_MANAGER_CAPACITY,
  DRAIN_MAX_PAGES,
  modelTraceDreamingThroughput,
} from './throughput_model';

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
      taskManagerCapacity: 12,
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
      taskManagerCapacity: 50,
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

  it('counts the next page too when a page takes under a minute', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      pageTokens: 200_000,
      batchLatencySeconds: 45,
      connectorTokensPerMinute: 150_000,
    });
    // A 45s page of 4 batches is followed at once by a second page that starts at 45s.
    expect(result.peakTokensPerMinute).toBe(400_000);
    expect(result.withinConnectorRate).toBe(false);
    expect(result.maxConcurrencyWithinRate).toBe(1);
  });

  it('limits the batches in flight to the task manager capacity', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 12,
      batches: 15,
    });
    expect(result.batchesInFlight).toBe(DEFAULT_TASK_MANAGER_CAPACITY);
    expect(result.wavesPerPage).toBe(2);
  });

  it('uses a known batch count instead of the fully packed estimate', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, batches: 15 });
    expect(result.batchesPerPage).toBe(15);
    expect(result.wavesPerPage).toBe(4);
  });

  it('adds the engine time to start a batch to every wave', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      batches: 15,
      batchLatencySeconds: 24,
      waveOverheadSeconds: 6,
    });
    expect(result.pageSeconds).toBe(120);
  });

  it('matches a page measured against the Elastic Inference Service', () => {
    // 15 batches of one session each, 24s p50 per batch, about 6s of engine time per wave.
    const measured = { batches: 15, batchLatencySeconds: 24, waveOverheadSeconds: 6 };
    const at = (concurrency: number) =>
      modelTraceDreamingThroughput({ ...defaults, ...measured, concurrency }).pageSeconds;
    expect(at(4)).toBe(120);
    expect(at(8)).toBe(60);
    expect(at(12)).toBe(60);
  });

  it('counts the waves that start in the first minute, up to the page', () => {
    // 24s of model call and 6s of engine time make a 30s wave, so two waves start in a minute.
    const peak = (concurrency: number) =>
      modelTraceDreamingThroughput({
        ...defaults,
        concurrency,
        batchLatencySeconds: 24,
        waveOverheadSeconds: 6,
      }).peakTokensPerMinute;
    expect(peak(4)).toBe(400_000);
    expect(peak(6)).toBe(600_000);
    expect(peak(8)).toBe(600_000);
    expect(peak(12)).toBe(600_000);
  });

  it('counts every page that starts in the first minute', () => {
    // A 10s page of 3 batches: 6 pages start in the minute, 18 batches in all.
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 8,
      pageTokens: 150_000,
      batchLatencySeconds: 10,
      connectorTokensPerMinute: 200_000,
    });
    expect(result.pageSeconds).toBe(10);
    expect(result.peakTokensPerMinute).toBe(900_000);
    expect(result.withinConnectorRate).toBe(false);
    expect(result.maxConcurrencyWithinRate).toBe(0);
  });

  it('counts the tokens a partially packed page holds, not full batches', () => {
    // 15 batches of about 35k tokens: the first minute holds both waves of one page, 528k tokens.
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 8,
      batches: 15,
      pageTokens: 528_000,
      batchLatencySeconds: 24,
      waveOverheadSeconds: 6,
    });
    expect(result.pageSeconds).toBe(60);
    expect(result.peakTokensPerMinute).toBe(528_000);
    expect(result.peakTokensPerMinute).toBeLessThan(15 * 50_000);
  });

  it('bounds a partly packed page by batch_tokens per started batch and by the page', () => {
    const at = (concurrency: number) =>
      modelTraceDreamingThroughput({
        ...defaults,
        concurrency,
        batches: 15,
        pageTokens: 528_000,
        batchLatencySeconds: 24,
        waveOverheadSeconds: 6,
      }).peakTokensPerMinute;
    // 8 batches start in the minute at 4: 8 x 50k, below the page.
    expect(at(4)).toBe(400_000);
    expect(at(8)).toBe(528_000);
  });

  it('models an empty read as one batch rather than dividing by zero', () => {
    const result = modelTraceDreamingThroughput({ ...defaults, batches: 0, pageTokens: 0 });
    expect(result.batchesPerPage).toBe(1);
    expect(Number.isFinite(result.pageSeconds)).toBe(true);
    expect(Number.isFinite(result.sustainedTokensPerMinute)).toBe(true);
  });

  it('does not understate a batch of up to batch_tokens in an uneven page', () => {
    // A 75k page of 50k and 25k batches: the first request alone sends 50k.
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 1,
      batches: 2,
      pageTokens: 75_000,
      batchLatencySeconds: 90,
      connectorTokensPerMinute: 40_000,
    });
    expect(result.peakTokensPerMinute).toBe(50_000);
    expect(result.withinConnectorRate).toBe(false);
    expect(result.maxConcurrencyWithinRate).toBe(0);
  });

  it('does not count the page that starts at the minute', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      concurrency: 6,
      batchLatencySeconds: 24,
      waveOverheadSeconds: 6,
    });
    expect(result.pageSeconds).toBe(60);
    expect(result.peakTokensPerMinute).toBe(600_000);
  });

  it('finds the concurrency a connector rate allows from the same peak', () => {
    const result = modelTraceDreamingThroughput({
      ...defaults,
      batchLatencySeconds: 24,
      waveOverheadSeconds: 6,
      connectorTokensPerMinute: 450_000,
    });
    expect(result.maxConcurrencyWithinRate).toBe(4);
    expect(
      modelTraceDreamingThroughput({
        ...defaults,
        concurrency: 5,
        batchLatencySeconds: 24,
        waveOverheadSeconds: 6,
      }).peakTokensPerMinute
    ).toBe(500_000);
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
