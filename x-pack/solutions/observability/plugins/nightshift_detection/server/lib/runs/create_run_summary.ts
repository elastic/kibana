/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunStatus, RunSummary } from '../../../common/run_summary';
import type { TickResult } from '../../../common/tick';
import { getErrorMessage } from '../errors/get_error_message';

/** The tick results a summary is written for: an unavailable engine writes nothing. */
export type SummarizedTickResult = Extract<TickResult, { status: 'completed' | 'busy' }>;

/**
 * The notes a summary keeps per strategy. Known failures writes one per unwatched knowledge
 * indicator, and health reads and returns them, so the rest are counted instead of stored.
 */
const MAX_SUMMARY_NOTES = 20;

const capNotes = (notes: string[]): string[] =>
  notes.length <= MAX_SUMMARY_NOTES
    ? notes
    : [
        ...notes.slice(0, MAX_SUMMARY_NOTES),
        `and ${notes.length - MAX_SUMMARY_NOTES} more not stored`,
      ];

const getRunStatus = ({
  result,
  isAborted,
}: {
  result: SummarizedTickResult | undefined;
  isAborted: boolean;
}): RunStatus => {
  // Nothing a run awaits outside its strategies takes the abort signal, so an abort never makes it throw.
  if (result === undefined) {
    return 'failed';
  }
  if (result.status === 'busy') {
    return 'busy';
  }

  // Before the abort: one that arrives after every strategy stored its signals cost the run nothing.
  const failed = result.strategies.filter(({ error }) => error !== undefined).length;
  if (failed === 0) {
    return 'ok';
  }
  if (isAborted) {
    return 'aborted';
  }
  if (failed === result.strategies.length) {
    return 'failed';
  }
  return 'partial';
};

/** The summary of one tick; without a `result`, the run threw before it finished and `error` says why. */
export const createRunSummary = ({
  runId,
  spaceId,
  startedAt,
  endedAt,
  result,
  error,
  isAborted,
}: {
  runId: string;
  spaceId: string;
  startedAt: number;
  endedAt: number;
  result?: SummarizedTickResult;
  error?: unknown;
  isAborted: boolean;
}): RunSummary => ({
  '@timestamp': new Date(endedAt).toISOString(),
  run_id: runId,
  space_id: spaceId,
  started_at: new Date(startedAt).toISOString(),
  duration_ms: endedAt - startedAt,
  status: getRunStatus({ result, isAborted }),
  ...(result === undefined ? { error: getErrorMessage(error) } : {}),
  // Field by field: the mapping is strict, so a field added to the tick result must not reach the
  // summary before it is mapped.
  strategies: (result?.strategies ?? []).map(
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
  ),
});
