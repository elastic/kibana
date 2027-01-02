/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Body of `POST /internal/nightshift/detection/_tick`. */
export interface DetectionEngineTickBody {
  /**
   * Start every due strategy at its latest settled cadence boundary instead of replaying what
   * it missed, and report the skipped minutes.
   */
  skip_backlog: boolean;
}

/** Requirements in evaluation order; the first unmet one is the reason reported. */
export type AvailabilityUnavailableReason =
  | 'feature_flag'
  | 'project_type'
  | 'pricing_tier'
  | 'license';

/** What one strategy did in a tick. */
export interface StrategyRunResult {
  id: string;
  /** The window the strategy covered, `[from, to)` in epoch milliseconds. */
  from: number;
  to: number;
  /** Signals from this window published during this tick. */
  signals: number;
  /** Published breached signals from this window. */
  breached: number;
  /**
   * Minutes before `from` the strategy never read: it was too far behind, or the tick skipped the
   * backlog.
   */
  skipped_minutes: number;
  notes: string[];
  /** Set when the strategy failed or ran out of time; its generator state did not move. */
  error?: string;
  /** Set when the caller had already cancelled the run as the strategy failed. */
  aborted?: true;
}

export interface TickTriageResult {
  outcomes: Record<string, number>;
  events: { opened: number; changed: number; closed: number };
  judge: { calls: number; template_fallbacks: number };
  published_signals: number;
  published_range?: { from: string; to: string };
  /** Queue entries left for the next run because a queue write conflicted. */
  waiting: number;
  stopped?: 'deadline' | 'cancelled';
}

/** What a tick did. */
export type TickResult =
  | {
      run_id: string;
      status: 'completed';
      strategies: StrategyRunResult[];
      triage?: TickTriageResult;
    }
  | { run_id: string; status: 'busy'; strategies: [] }
  | {
      run_id: string;
      status: 'unavailable';
      /** The first requirement this deployment does not meet. */
      reason: AvailabilityUnavailableReason;
      strategies: [];
    };
