/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StrategyRunResult } from './tick';

/**
 * How a run ended:
 * - `ok`: every due strategy covered its window.
 * - `partial`: some due strategies failed.
 * - `failed`: every due strategy failed, or the run threw before it finished.
 * - `aborted`: the caller cancelled the run.
 * - `busy`: another run held the space, so this one did nothing.
 * - `paused`: the space is paused (#2086).
 */
export type RunStatus = 'ok' | 'partial' | 'failed' | 'aborted' | 'busy' | 'paused';

/**
 * What one strategy did in a run. Its fields are listed, not the whole tick result, so a field added
 * to the tick result does not reach the strict mapping before it is mapped.
 */
export type StrategyRunSummary = Pick<
  StrategyRunResult,
  'id' | 'from' | 'to' | 'signals' | 'breached' | 'skipped_minutes' | 'notes' | 'error'
>;

/**
 * One document per run in `.nightshift-detection_engine-run_summaries`. The optional counts are
 * filled by the PRs that produce them: outcomes (#2080), events (#2083), judge calls (#2079),
 * tokens and cost (#2089).
 */
export interface RunSummary {
  /** When the run ended and the summary was written. */
  '@timestamp': string;
  run_id: string;
  space_id: string;
  started_at: string;
  duration_ms: number;
  status: RunStatus;
  /** Why a run that threw before it finished failed. */
  error?: string;
  /** The strategies that were due; empty for a busy run. */
  strategies: StrategyRunSummary[];
  /** Signals per triage outcome. Stored, never searched. */
  outcomes?: Record<string, number>;
  events?: { opened: number; changed: number; closed: number };
  judge?: { calls: number; template_fallbacks: number };
  tokens?: { prompt_tokens: number; cached_tokens: number; completion_tokens: number };
  cost?: { usd: number };
}

/** The largest page `GET /internal/nightshift/detection/_debug/runs` returns. */
export const MAX_RUNS_PAGE_SIZE = 200;

/** Response of `GET /internal/nightshift/detection/_debug/runs`, newest first. */
export interface RunsResponse {
  runs: RunSummary[];
}
