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
   * Input tokens the batches submit within the first minute of a run: each batch sends its input
   * when it starts, so this is not spread over the batch latency. The waves that start within the
   * minute add to it, and so do the next pages when a page takes less than a minute. An upper
   * bound: every batch that starts counts as `batchTokens`, and a page counts for at most its own
   * tokens.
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
    Math.max(1, batches ?? Math.ceil(pageTokens / batchTokens)),
    MAX_SESSION_TRANSCRIPTS_BATCHES
  );
  const waveSeconds = batchLatencySeconds + waveOverheadSeconds;
  const shapeFor = (inFlight: number) => {
    const waves = Math.ceil(batchesPerPage / inFlight);
    const seconds = waves * waveSeconds + pageOverheadSeconds;
    // The first page always runs. After page k the loop continues while (k + 1) pages fit the budget.
    const pages = Math.min(
      DRAIN_MAX_PAGES,
      Math.max(1, Math.ceil(drainBudgetSeconds / seconds) - 1)
    );
    return { waves, seconds, pages };
  };
  const {
    waves: wavesPerPage,
    seconds: pageSeconds,
    pages: pagesPerRun,
  } = shapeFor(effectiveConcurrency);
  const runSeconds = pagesPerRun * pageSeconds;
  const fitsTimeout = runSeconds <= timeoutSeconds;
  const fitsBatchTimeout = batchLatencySeconds <= batchTimeoutMinutes * 60;
  const tokensPerPage = Math.min(pageTokens, batchesPerPage * batchTokens);

  const batchesInFlight = Math.min(effectiveConcurrency, batchesPerPage);
  // Every batch that starts in the first minute of a run sends its input then: the waves of the
  // first page, and the pages that follow at once when a page takes less than a minute.
  // The sizes of the batches are not known, so a started batch counts as `batchTokens`, an upper
  // bound, and a page never counts for more than the tokens it holds.
  const peakFor = (inFlight: number) => {
    const { waves, seconds, pages } = shapeFor(inFlight);
    let tokens = 0;
    for (let page = 0; page < pages; page++) {
      let started = 0;
      for (let wave = 0; wave < waves; wave++) {
        if (page * seconds + wave * waveSeconds < 60) {
          started += Math.min(inFlight, batchesPerPage - wave * inFlight);
        }
      }
      tokens += Math.min(started * batchTokens, tokensPerPage);
    }
    return tokens;
  };
  const peakTokensPerMinute = peakFor(effectiveConcurrency);
  const maxConcurrencyWithin = (rate: number) => {
    const ceiling = Math.min(DEFAULT_PARALLEL_MAX_CONCURRENCY, Math.max(1, taskManagerCapacity));
    let best = 0;
    while (best < ceiling && peakFor(best + 1) <= rate) {
      best++;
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
