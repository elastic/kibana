/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunStatus, RunSummary } from '../../../common/run_summary';
import type { TickResult, TickTriageResult } from '../../../common/tick';
import { getErrorMessage } from '../errors/get_error_message';

/** The tick results a summary is written for: an unavailable engine writes nothing. */
export type SummarizedTickResult = Extract<TickResult, { status: 'completed' | 'busy' }>;

/**
 * The notes a summary keeps per strategy. Known failures writes one per unwatched knowledge
 * indicator, and health reads and returns them, so the earliest are counted instead of stored. The
 * engine adds its own notes after the generator's, and those warn of a partly covered window or a
 * signal that was lost, so the newest notes are the ones kept.
 */
const MAX_SUMMARY_NOTES = 20;

const capNotes = (notes: string[]): string[] =>
  notes.length <= MAX_SUMMARY_NOTES
    ? notes
    : [
        `${notes.length - MAX_SUMMARY_NOTES} earlier notes not stored`,
        ...notes.slice(-MAX_SUMMARY_NOTES),
      ];

const getRunStatus = (result: SummarizedTickResult | undefined): RunStatus => {
  if (result === undefined) {
    return 'failed';
  }
  if (result.status === 'busy') {
    return 'busy';
  }
  const failed = result.strategies.filter(({ error }) => error !== undefined);
  if (failed.some(({ aborted }) => aborted)) {
    return 'aborted';
  }
  if (failed.length > 0 && failed.length === result.strategies.length) {
    return 'failed';
  }
  if (result.triage?.stopped) {
    return result.triage.stopped === 'deadline' ? 'partial' : 'aborted';
  }
  return failed.length > 0 ? 'partial' : 'ok';
};

/** The summary of a tick the `_tick` route refused before the engine ran. */
export const createRefusedRunSummary = ({
  runId,
  spaceId,
  startedAt,
  endedAt,
  error,
}: {
  runId: string;
  spaceId: string;
  startedAt: number;
  endedAt: number;
  error: unknown;
}): RunSummary => ({
  '@timestamp': new Date(endedAt).toISOString(),
  run_id: runId,
  space_id: spaceId,
  started_at: new Date(startedAt).toISOString(),
  duration_ms: endedAt - startedAt,
  status: 'refused',
  error: getErrorMessage(error),
  strategies: [],
});

/** The summary of one tick; without a `result`, the run threw before it finished and `error` says why. */
export const createRunSummary = ({
  runId,
  spaceId,
  startedAt,
  endedAt,
  result,
  error,
  judge,
}: {
  runId: string;
  spaceId: string;
  startedAt: number;
  endedAt: number;
  result?: SummarizedTickResult;
  error?: unknown;
  judge?: TickTriageResult['judge'];
}): RunSummary => {
  const triageOutcomes =
    result?.status === 'completed' && result.triage
      ? {
          outcomes: result.triage.outcomes,
          events: result.triage.events,
          judge: result.triage.judge,
          published_signals: result.triage.published_signals,
          triage_waiting: result.triage.waiting,
          ...(result.triage.stopped && { triage_stop: result.triage.stopped }),
        }
      : undefined;

  const errorMessage = result === undefined ? { error: getErrorMessage(error) } : undefined;
  const judgeResult =
    judge && (judge.calls > 0 || judge.template_fallbacks > 0) ? { judge } : undefined;

  const strategies = (result?.strategies ?? []).map(
    ({
      id,
      from,
      to,
      signals,
      breached,
      skipped_minutes: skippedMinutes,
      notes,
      error: failure,
    }) => ({
      id,
      from,
      to,
      signals,
      breached,
      skipped_minutes: skippedMinutes,
      notes: capNotes(notes),
      ...(failure !== undefined ? { error: failure } : {}),
    })
  );

  return {
    '@timestamp': new Date(endedAt).toISOString(),
    run_id: runId,
    space_id: spaceId,
    started_at: new Date(startedAt).toISOString(),
    duration_ms: endedAt - startedAt,
    status: getRunStatus(result),
    ...errorMessage,
    ...triageOutcomes,
    ...judgeResult,
    // Field by field: the mapping is strict, so a field added to the tick result must not reach the
    // summary before it is mapped.
    strategies,
  };
};
