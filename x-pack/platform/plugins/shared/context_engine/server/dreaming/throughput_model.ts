/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_PARALLEL_MAX_CONCURRENCY } from '@kbn/workflows';
import { MAX_SESSION_TRANSCRIPTS_BATCHES } from '../../common/step_types/read_session_transcripts';

/**
 * The time the transcript dreaming `drain` loop plans to use (`drain_budget_seconds` of the
 * workflow definition, set apart from the run timeout). The loop reads another page only while
 * the time so far plus the slowest page stays under it.
 */
export const DEFAULT_DRAIN_BUDGET_SECONDS = 1440;
/** The most pages a run reads: `max-iterations` of the `drain` loop. */
export const DRAIN_MAX_PAGES = 100;
/** The timeout of one batch workflow, in minutes (`dreaming_transcripts_batch.yaml`). */
export const DEFAULT_BATCH_TIMEOUT_MINUTES = 25;
/**
 * Tasks a Kibana node runs at once (`xpack.task_manager.capacity`). Each running batch is a task, so
 * a `parallel` step never has more batches in flight than this on one node.
 */
export const DEFAULT_TASK_MANAGER_CAPACITY = 10;

export interface TraceDreamingThroughputInput {
  /** Branches of the `parallel` step running at once. */
  concurrency: number;
  /** Run timeout of the transcript dreaming workflow, in minutes. */
  runTimeoutMinutes: number;
  /** Seconds one batch workflow takes: the load, the model call, any retry and the writes. */
  batchLatencySeconds: number;
  /** Estimated tokens of one batch (`batch_tokens`). */
  batchTokens: number;
  /** Estimated tokens one page reads (`max_tokens`). */
  pageTokens: number;
  /**
   * Batches of a page when known, for example counted from a read. Defaults to the fully packed
   * `pageTokens / batchTokens`; sessions that do not fill a batch make more.
   */
  batches?: number;
  /** Seconds the engine takes to start a batch once a slot is free, per wave. Defaults to 0. */
  waveOverheadSeconds?: number;
  /** Tasks the node runs at once. Defaults to {@link DEFAULT_TASK_MANAGER_CAPACITY}. */
  taskManagerCapacity?: number;
  /** Seconds a page spends outside its batches: the read, the tally and the checkpoint. Defaults to 0. */
  pageOverheadSeconds?: number;
  /** Input tokens per minute the connector accepts. Omit when unknown. */
  connectorTokensPerMinute?: number;
  /** Seconds the drain loop plans to use. Defaults to {@link DEFAULT_DRAIN_BUDGET_SECONDS}. */
  drainBudgetSeconds?: number;
  /** Timeout of one batch workflow, in minutes. Defaults to {@link DEFAULT_BATCH_TIMEOUT_MINUTES}. */
  batchTimeoutMinutes?: number;
}

export interface TraceDreamingThroughput {
  /** Batches a page holds when the transcripts pack fully: `pageTokens / batchTokens`, at most the `parallel` fan-out. */
  batchesPerPage: number;
  /** Rounds of batches a page needs: `batchesPerPage / concurrency`. */
  wavesPerPage: number;
  /** Seconds one page takes. */
  pageSeconds: number;
  /** Pages one run reads before the drain budget or the loop cap stops it, at least 1. */
  pagesPerRun: number;
  /** Seconds the run takes: `pagesPerRun x pageSeconds`. */
  runSeconds: number;
  /** Whether the run ends within the run timeout. */
  fitsTimeout: boolean;
  /** Whether a batch ends within the batch workflow timeout. A batch that does not fails the page. */
  fitsBatchTimeout: boolean;
  /** Estimated tokens one run processes: every page when the run and its batches end in time, none otherwise. */
  tokensPerRun: number;
  /** Batches in flight at once: the concurrency, or fewer when the task capacity or the page's batches are fewer. */
  batchesInFlight: number;
  /**
   * Input tokens the batches submit within the first minute of a page: each batch sends its input
   * when it starts, so this is not spread over the batch latency. Waves that start within the
   * minute, given the batch latency and the engine time per wave, add to it, up to the page.
   */
  peakTokensPerMinute: number;
  /** Input tokens per minute averaged over the whole run. */
  sustainedTokensPerMinute: number;
  /** Whether the one-minute peak stays within the connector rate, true when the rate is unknown. */
  withinConnectorRate: boolean;
  /**
   * The highest concurrency whose one-minute peak stays within the connector rate, at most the engine limit.
   * `undefined` when the rate is unknown, 0 when even one batch at a time exceeds it.
   */
  maxConcurrencyWithinRate?: number;
}

/**
 * Models what one transcript dreaming run can process. Pages run one after another and a page's
 * batches run `concurrency` at a time. A run that times out moves no cursor for the page it was
 * on, so it processes nothing it did not checkpoint; the model counts such a run as 0.
 */
export const modelTraceDreamingThroughput = ({
  concurrency,
  runTimeoutMinutes,
  batchLatencySeconds,
  batchTokens,
  pageTokens,
  batches,
  waveOverheadSeconds = 0,
  taskManagerCapacity = DEFAULT_TASK_MANAGER_CAPACITY,
  pageOverheadSeconds = 0,
  connectorTokensPerMinute,
  drainBudgetSeconds = DEFAULT_DRAIN_BUDGET_SECONDS,
  batchTimeoutMinutes = DEFAULT_BATCH_TIMEOUT_MINUTES,
}: TraceDreamingThroughputInput): TraceDreamingThroughput => {
  const effectiveConcurrency = Math.min(
    Math.max(1, concurrency),
    DEFAULT_PARALLEL_MAX_CONCURRENCY,
    Math.max(1, taskManagerCapacity)
  );
  const timeoutSeconds = runTimeoutMinutes * 60;

  const batchesPerPage = Math.min(
    batches ?? Math.ceil(pageTokens / batchTokens),
    MAX_SESSION_TRANSCRIPTS_BATCHES
  );
  const waveSeconds = batchLatencySeconds + waveOverheadSeconds;
  const wavesPerPage = Math.ceil(batchesPerPage / effectiveConcurrency);
  const pageSeconds = wavesPerPage * waveSeconds + pageOverheadSeconds;
  // The first page always runs. After page k the loop continues while (k + 1) pages fit the budget.
  const pagesPerRun = Math.min(
    DRAIN_MAX_PAGES,
    Math.max(1, Math.ceil(drainBudgetSeconds / pageSeconds) - 1)
  );
  const runSeconds = pagesPerRun * pageSeconds;
  const fitsTimeout = runSeconds <= timeoutSeconds;
  const fitsBatchTimeout = batchLatencySeconds <= batchTimeoutMinutes * 60;
  const tokensPerPage = Math.min(pageTokens, batchesPerPage * batchTokens);

  const batchesInFlight = Math.min(effectiveConcurrency, batchesPerPage);
  const startsPerMinute = Math.ceil(60 / waveSeconds);
  // Waves that start within the first minute of a page submit their batches then, up to the page.
  const peakFor = (inFlight: number) =>
    Math.min(Math.min(inFlight, batchesPerPage) * startsPerMinute, batchesPerPage) * batchTokens;
  const peakTokensPerMinute = Math.min(peakFor(effectiveConcurrency), tokensPerPage);
  const maxConcurrencyWithin = (rate: number) => {
    const ceiling = Math.min(DEFAULT_PARALLEL_MAX_CONCURRENCY, Math.max(1, taskManagerCapacity));
    let best = 0;
    for (let inFlight = 1; inFlight <= ceiling; inFlight++) {
      if (Math.min(peakFor(inFlight), tokensPerPage) <= rate) {
        best = inFlight;
      }
    }
    return best;
  };
  const tokensPerRun = fitsTimeout && fitsBatchTimeout ? pagesPerRun * tokensPerPage : 0;

  return {
    batchesPerPage,
    wavesPerPage,
    pageSeconds,
    pagesPerRun,
    runSeconds,
    fitsTimeout,
    fitsBatchTimeout,
    tokensPerRun,
    batchesInFlight,
    peakTokensPerMinute,
    sustainedTokensPerMinute: (pagesPerRun * tokensPerPage * 60) / runSeconds,
    withinConnectorRate:
      connectorTokensPerMinute === undefined || peakTokensPerMinute <= connectorTokensPerMinute,
    ...(connectorTokensPerMinute !== undefined && {
      maxConcurrencyWithinRate: maxConcurrencyWithin(connectorTokensPerMinute),
    }),
  };
};
