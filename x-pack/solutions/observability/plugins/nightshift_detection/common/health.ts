/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The engine's health in a space, worst first:
 * - `paused`: the space is paused (#2086); nothing runs, on purpose.
 * - `not_set_up`: the space has no detection service account, so nothing runs.
 * - `stalled`: no run in the last 7 minutes.
 * - `degraded`: a strategy is far behind or keeps failing.
 * - `healthy`: none of the above.
 */
export type EngineHealthStatus = 'paused' | 'not_set_up' | 'stalled' | 'degraded' | 'healthy';

/** How one strategy is doing in the space. */
export interface StrategyHealth {
  id: string;
  name: string;
  /**
   * When the last run that had the strategy due started, within the last hour.
   */
  last_run_at: string | null;
  /**
   * Minutes between now and the end of the last window the strategy covered, less its settle
   * delay, to a tenth. `null` when it never covered one.
   */
  lag_minutes: number | null;
  /** Failed runs in a row, newest first, within the last hour. */
  consecutive_failures: number;
  /**
   * The newest error within the last hour. It can predate a recovery: a strategy that runs again
   * without failing keeps it, with `consecutive_failures` at 0.
   */
  last_error: string | null;
  signals_last_hour: number;
  /** What the strategy's last run within the hour noted, such as a source it could not read. */
  last_run_notes: string[];
}

/** Response of `GET /internal/nightshift/detection/health`. */
export interface EngineHealth {
  status: EngineHealthStatus;
  /** Why the status is not `healthy`, in words for people. */
  reasons: string[];
  /** When the last run of the space that was not busy started, within the last hour. */
  last_run_at: string | null;
  /** Events opened in the last hour (#2083). */
  events_opened_last_hour: number;
  /** Triager calls since midnight UTC (#2079). */
  triager_calls_today: number;
  /** What the triager cost since midnight UTC, in US dollars (#2089). */
  cost_today_usd: number;
  strategies: StrategyHealth[];
}
