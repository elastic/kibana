/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DispatcherPipelineInput, DispatcherPipelineResult } from './types';

/**
 * Derives the next persisted watermark from a tick's outcome.
 *
 * Rules (applied in order):
 * - Aborted (the tick stopped in any step, or DispatchStep left groups unattempted),
 *   commit_failed (an alert action write failed), or inline_stats_too_large (scan query
 *   rejected): no advance.
 * - Deferred (a step left alerts for the next tick): advance to the truncation edge, even
 *   on no_actions.
 * - No actions: window fully consumed. Advance to windowEnd.
 * - Truncated (row count === `dispatcher.run.alerts.max`): advance to the last fetched
 *   alert's timestamp (the truncation edge); the deferred tail is re-read next tick.
 * - All other outcomes (no_alerts, normal completion): advance to windowEnd.
 *
 * The result is always clamped to `≥ eventWatermark` so the watermark never regresses.
 */
export const computeNextWatermark = ({
  input,
  result,
}: {
  input: DispatcherPipelineInput;
  result: DispatcherPipelineResult;
}): Date => {
  const { eventWatermark, windowEnd } = input;
  const { finalState, haltReason } = result;

  let nextWatermark: Date;

  if (
    haltReason === 'aborted' ||
    haltReason === 'commit_failed' ||
    haltReason === 'inline_stats_too_large'
  ) {
    // Pipeline stopped before every alert was recorded — do not advance.
    //   'aborted': TM signal or tick deadline stopped the pipeline in any step, or
    //     DispatchStep stopped with groups never attempted; their alerts have no record yet.
    //     Transient: holds stuckTicks; increments backoffTicks unless DispatchStep concluded
    //     some groups first (`progressed`), which resets it.
    //   'commit_failed': DispatchStep could not write alert action records and stopped
    //     scheduling; the unrecorded groups are dispatched again next tick.
    //     Transient: increments backoffTicks (holds stuckTicks).
    //   'inline_stats_too_large': ES rejected the INLINE STATS pre-fetch query (sub-plan
    //     too large); scan was refused, not executed. Non-transient: stuckTicks increments
    //     so the pre-fetch escape hatch can eventually force-advance. Do NOT fall through
    //     to the no_alerts path — that would advance to windowEnd on the first hit.
    nextWatermark = eventWatermark;
  } else if (finalState.scan?.deferred) {
    // A step deferred alerts to the next tick (HydrateAlertDataStep budget). They have no record,
    // so even a no_actions tick must stop at the edge: windowEnd could skip them past the overlap.
    nextWatermark = finalState.scan.truncationEdge() ?? eventWatermark;
  } else if (haltReason === 'no_actions') {
    // All alerts were filtered (e.g. maintenance window) — window fully consumed.
    // Must be checked before the truncated branch: a truncated batch where all
    // alerts were filtered still advanced through the full window logically.
    nextWatermark = windowEnd;
  } else if (finalState.scan?.truncated) {
    // ESQL_QUERY_ROW_LIMIT hit: advance to the truncation edge; the tail will be
    // re-read from eventWatermark - OVERLAP on the next tick.
    nextWatermark = finalState.scan.truncationEdge() ?? eventWatermark;
  } else {
    // Window fully consumed (no_alerts, or normal completion).
    nextWatermark = windowEnd;
  }

  // Never regress below the current watermark.
  // Guard against Invalid Date from a corrupt last_event_timestamp — NaN comparisons
  // always return false, so an Invalid Date would bypass the clamp and be returned.
  if (Number.isNaN(nextWatermark.getTime())) return eventWatermark;
  return nextWatermark < eventWatermark ? eventWatermark : nextWatermark;
};
