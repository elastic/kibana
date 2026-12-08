/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_PARALLEL_MAX_CONCURRENCY } from '@kbn/workflows';
import { MAX_SESSION_TRANSCRIPTS_BATCHES } from '../../common/step_types/read_session_transcripts';

/**
 * The share of the run timeout the transcript dreaming `drain` loop plans to use
 * (`drain_budget_seconds` of the workflow definition). The loop reads another page only while the
 * time so far plus the slowest page stays under it.
 */
export const DRAIN_BUDGET_SHARE = 0.8;

export interface TraceDreamingThroughputInput {
  /** Branches of the `parallel` step running at once. */
  concurrency: number;
  /** Run timeout of the transcript dreaming workflow, in minutes. */
  runTimeoutMinutes: number;
  /** Seconds one batch takes: the model call and the writes. */
  batchLatencySeconds: number;
  /** Estimated tokens of one batch (`batch_tokens`). */
  batchTokens: number;
  /** Estimated tokens one page reads (`max_tokens`). */
  pageTokens: number;
  /** Seconds a page spends outside its batches: the read, the tally and the checkpoint. Defaults to 0. */
  pageOverheadSeconds?: number;
  /** Input tokens per minute the connector accepts. Omit when unknown. */
  connectorTokensPerMinute?: number;
}

export interface TraceDreamingThroughput {
  /** Batches a page holds when the transcripts pack fully: `pageTokens / batchTokens`, at most the `parallel` fan-out. */
  batchesPerPage: number;
  /** Rounds of batches a page needs: `batchesPerPage / concurrency`. */
  wavesPerPage: number;
  /** Seconds one page takes. */
  pageSeconds: number;
  /** Pages one run reads before the drain budget stops it, at least 1. */
  pagesPerRun: number;
  /** Seconds the run takes: `pagesPerRun x pageSeconds`. */
  runSeconds: number;
  /** Whether the run ends within the run timeout. */
  fitsTimeout: boolean;
  /** Estimated tokens one run processes: every page when the run ends in time, none when it times out. */
  tokensPerRun: number;
  /** Input tokens per minute the batches send while a full wave is in flight. */
  peakTokensPerMinute: number;
  /** Input tokens per minute over the whole run. */
  sustainedTokensPerMinute: number;
  /** Whether the peak stays within the connector rate, true when the rate is unknown. */
  withinConnectorRate: boolean;
  /**
   * The highest concurrency whose peak stays within the connector rate, at most the engine limit.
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
  pageOverheadSeconds = 0,
  connectorTokensPerMinute,
}: TraceDreamingThroughputInput): TraceDreamingThroughput => {
  const effectiveConcurrency = Math.min(Math.max(1, concurrency), DEFAULT_PARALLEL_MAX_CONCURRENCY);
  const timeoutSeconds = runTimeoutMinutes * 60;
  const drainBudgetSeconds = timeoutSeconds * DRAIN_BUDGET_SHARE;

  const batchesPerPage = Math.min(
    Math.ceil(pageTokens / batchTokens),
    MAX_SESSION_TRANSCRIPTS_BATCHES
  );
  const wavesPerPage = Math.ceil(batchesPerPage / effectiveConcurrency);
  const pageSeconds = wavesPerPage * batchLatencySeconds + pageOverheadSeconds;
  // The first page always runs. After page k the loop continues while (k + 1) pages fit the budget.
  const pagesPerRun = Math.max(1, Math.ceil(drainBudgetSeconds / pageSeconds) - 1);
  const runSeconds = pagesPerRun * pageSeconds;
  const fitsTimeout = runSeconds <= timeoutSeconds;
  const tokensPerPage = Math.min(pageTokens, batchesPerPage * batchTokens);

  const peakTokensPerMinute = (effectiveConcurrency * batchTokens * 60) / batchLatencySeconds;
  const tokensPerRun = fitsTimeout ? pagesPerRun * tokensPerPage : 0;

  return {
    batchesPerPage,
    wavesPerPage,
    pageSeconds,
    pagesPerRun,
    runSeconds,
    fitsTimeout,
    tokensPerRun,
    peakTokensPerMinute,
    sustainedTokensPerMinute: (pagesPerRun * tokensPerPage * 60) / runSeconds,
    withinConnectorRate:
      connectorTokensPerMinute === undefined || peakTokensPerMinute <= connectorTokensPerMinute,
    ...(connectorTokensPerMinute !== undefined && {
      maxConcurrencyWithinRate: Math.min(
        DEFAULT_PARALLEL_MAX_CONCURRENCY,
        Math.max(
          0,
          Math.floor((connectorTokensPerMinute * batchLatencySeconds) / (batchTokens * 60))
        )
      ),
    }),
  };
};
