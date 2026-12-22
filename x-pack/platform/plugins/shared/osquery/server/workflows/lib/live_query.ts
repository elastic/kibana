/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import {
  DEADLINE_READ_GRACE_POLLS,
  POLL_POLICY,
  RESULTS_GRACE_MS,
  RESULTS_GRACE_POLL_MS,
  RESULTS_SETTLE_POLLS,
} from '../../../common/workflows/contract/budget';
import { OutputErrorCode } from '../../../common/workflows/contract/error_codes';
import type { OutputErrorCodeValue } from '../../../common/workflows/contract/error_codes';
import type { StepStatus, TargetInput } from '../../../common/workflows/contract/schemas';
import { DISPATCH_API_HEADERS, PUBLIC_API_HEADERS } from './api_headers';
import { collectResults, countIndexedResults } from './collect_results';
import type { OutputBudget } from './collect_results';
import type { ResultRow } from './build_rows';
import { toDispatchRejection } from './errors';
import { deriveStepStatus, statusForIncompleteRows } from './poll_contract';
import type { QueryCounters } from './poll_contract';
import type { KibanaApiCaller, StepLogger } from './types';

export interface PollQuerySpec {
  query_id: string;
  action_id: string;
  ecs_keys: string[];
  /** Searchable result count seen by the last poll, while it was below the reported rows. */
  indexed?: number;
  /** Polls in a row that saw `indexed` unchanged. */
  stalled_polls?: number;
}

/** Durable state seeded by `start` and carried between polls. */
export interface LiveQueryPollState {
  action_id: string;
  deadline: string;
  max_rows: number;
  agents_total: number;
  dropped_agent_ids?: string[];
  queries: PollQuerySpec[];
  /** Failed status reads since the deadline passed. */
  deadline_read_failures?: number;
}

export interface QueryResult {
  query_id: string;
  action_id: string;
  status: StepStatus;
  agents: { total: number; responded: number; pending: number; failed: number };
  rows: ResultRow[];
  row_count: number;
  truncated: boolean;
  /**
   * Fewer rows were read than the agents counted (up to `max_rows`), and the output budget did
   * not cut them: the rows could not be read before the step had to finish. `status` is never
   * `success` when this is set.
   */
  results_unreadable?: boolean;
}

export type LiveQueryReading =
  | {
      type: 'pending';
      state: LiveQueryPollState;
      /** Set only while waiting for result documents inside the post-deadline grace. */
      nextPollDelayMs?: number;
    }
  | { type: 'failed'; errorCode: OutputErrorCodeValue }
  | { type: 'done'; results: QueryResult[] };

interface DispatchResponse {
  data: {
    action_id: string;
    agent_ids?: string[];
    agents?: string[];
    queries?: Array<{
      action_id: string;
      id?: string;
      ecs_mapping?: Record<string, unknown> | Array<{ key?: string }>;
    }>;
  };
}

interface DetailsResponse {
  data: {
    queries: Array<{
      action_id: string;
      docs?: number;
      pending?: number;
      responded?: number;
      successful?: number;
      failed?: number;
    }>;
  };
}

export type DispatchOutcome =
  | {
      type: 'dispatched';
      actionId: string;
      agentsTotal: number;
      droppedAgentIds: string[];
      queries: Array<{
        action_id: string;
        id?: string;
        ecs_mapping?: Record<string, unknown> | Array<{ key?: string }>;
      }>;
    }
  | { type: 'unconfirmed' };

const targetFields = (input: TargetInput) => ({
  ...(input.agent_ids ? { agent_ids: input.agent_ids } : {}),
  ...(input.agent_policy_ids ? { agent_policy_ids: input.agent_policy_ids } : {}),
  ...(input.agent_platforms ? { agent_platforms: input.agent_platforms } : {}),
});

/**
 * The one dispatching POST. A rejection raised by the route is thrown as an `ExecutionError`;
 * anything with an unknown outcome is `unconfirmed` and must not be retried.
 */
export const dispatchLiveQuery = async ({
  contextManager,
  logger,
  fields,
  target,
}: {
  contextManager: KibanaApiCaller;
  logger: StepLogger;
  fields: Record<string, unknown>;
  target: TargetInput;
}): Promise<DispatchOutcome> => {
  let body: DispatchResponse;
  try {
    ({ body } = await contextManager.callKibanaApi<DispatchResponse>({
      method: 'POST',
      path: '/api/osquery/live_queries',
      body: { ...fields, ...targetFields(target) },
      headers: DISPATCH_API_HEADERS,
    }));
  } catch (error) {
    const rejection = toDispatchRejection(error);
    if (rejection) throw rejection;

    logger.warn(`Live query dispatch unconfirmed: ${(error as Error).message}`);

    return { type: 'unconfirmed' };
  }

  const queries = body.data.queries ?? [];
  if (!body.data.action_id || queries.length === 0) {
    logger.warn('Live query dispatch returned no action or query ids');

    return { type: 'unconfirmed' };
  }

  const requested = target.agent_ids ? (body.data.agent_ids ?? target.agent_ids) : [];
  const resolved = new Set(body.data.agents ?? requested);

  return {
    type: 'dispatched',
    droppedAgentIds: Array.from(new Set(requested.filter((id) => !resolved.has(id)))),
    actionId: body.data.action_id,
    agentsTotal: body.data.agents?.length ?? target.agent_ids?.length ?? 0,
    queries,
  };
};

const isForbidden = (error: unknown): boolean =>
  error instanceof KibanaApiCallError && (error.status === 401 || error.status === 403);

/**
 * One poll of a dispatched live query. Never throws: a 401/403 or 404 ends the run with an
 * `error_code`, any other read failure keeps polling until the deadline and for
 * {@link DEADLINE_READ_GRACE_POLLS} polls after it. A `pending` reading carries the state for
 * the next poll.
 */
export const readLiveQuery = async ({
  contextManager,
  logger,
  state,
  budget,
}: {
  contextManager: KibanaApiCaller;
  logger: StepLogger;
  state: LiveQueryPollState;
  budget: OutputBudget;
}): Promise<LiveQueryReading> => {
  // The clock for this poll's decisions, read once so the deadline and the grace agree.
  const now = Date.now();
  // After the deadline the step keeps waiting, for a bounded time, for result documents the
  // agents already counted. The window is measured from the deadline, so it needs no state, and a
  // first poll that lands past it simply skips the wait.
  const deadlineMs = new Date(state.deadline).getTime();
  const deadlinePassed = now >= deadlineMs;
  const graceEndMs = deadlineMs + RESULTS_GRACE_MS;
  const inGrace = deadlinePassed && now < graceEndMs;
  // The poll policy spaces polls up to POLL_POLICY.maxMs apart, so a poll just before the deadline
  // could be followed by one after the whole grace, which would skip it. Ask for the next poll
  // earlier: before the deadline once it is within one policy delay, so one lands just past it, and
  // inside the grace so the last one lands past its end.
  const nextDelayMs = (): number | undefined => {
    // The engine adds the delay to the time this poll returns, after its awaited reads, so measure
    // it from now and not from the start of the poll.
    const returnedAt = Date.now();
    if (inGrace) return Math.max(1, Math.min(RESULTS_GRACE_POLL_MS, graceEndMs - returnedAt + 250));
    if (!deadlinePassed && deadlineMs - now <= POLL_POLICY.maxMs) {
      return Math.max(1, Math.min(RESULTS_GRACE_POLL_MS, deadlineMs - returnedAt + 250));
    }

    return undefined;
  };

  const pendingResults = (next: LiveQueryPollState): LiveQueryReading => {
    const nextPollDelayMs = nextDelayMs();

    return {
      type: 'pending',
      state: next,
      ...(nextPollDelayMs !== undefined ? { nextPollDelayMs } : {}),
    };
  };

  let details: DetailsResponse['data']['queries'] = [];
  try {
    const { body } = await contextManager.callKibanaApi<DetailsResponse>({
      method: 'GET',
      path: `/api/osquery/live_queries/${encodeURIComponent(state.action_id)}`,
      headers: PUBLIC_API_HEADERS,
    });
    details = body.data.queries;
    // The retry budget counts consecutive failed reads: a successful one starts it over. The engine
    // persists the returned state as a partial update that merges into the stored one, so a dropped
    // key would keep its old value after a resume: the reset has to be written as a value.
    if (state.deadline_read_failures) {
      state = { ...state, deadline_read_failures: 0 };
    }
  } catch (error) {
    // The action was dispatched, but this identity cannot read it back (needs `live_queries_read`)
    // or cannot see it: waiting out the deadline would only report a misleading `timed_out`.
    if (isForbidden(error)) {
      return { type: 'failed', errorCode: OutputErrorCode.STATUS_UNREADABLE_FORBIDDEN };
    }

    if (error instanceof KibanaApiCallError && error.status === 404) {
      return { type: 'failed', errorCode: OutputErrorCode.ACTION_NOT_VISIBLE };
    }

    logger.warn(`Live query ${state.action_id} poll failed: ${(error as Error).message}`);

    // Without counters nothing can be concluded before the deadline. After it, one failed read
    // must not turn a finished run into `timed_out`: retry a few times first.
    if (!deadlinePassed) return pendingResults(state);

    const failures = (state.deadline_read_failures ?? 0) + 1;
    if (failures <= DEADLINE_READ_GRACE_POLLS) {
      // Plain `pending`, not `pendingResults`: the 5 s grace cadence exists to wait for result
      // documents, and would shrink the retries to a few seconds of a status outage.
      return { type: 'pending', state: { ...state, deadline_read_failures: failures } };
    }
  }

  const finished: Array<{
    spec: PollQuerySpec;
    status: StepStatus;
    counters: QueryCounters;
    rowCount: number;
  }> = [];
  for (const spec of state.queries) {
    const detail = details.find((query) => query.action_id === spec.action_id);
    const counters = {
      responded: detail?.responded ?? 0,
      // `pending` counts distinct agents; it goes negative only if a non-targeted agent answered
      // (or the route fell back to an approximate count).
      pending: Math.max(0, detail?.pending ?? state.agents_total),
      failed: detail?.failed ?? 0,
      successful: detail?.successful ?? 0,
    };
    const status = deriveStepStatus(counters, deadlinePassed);
    if (status === undefined) return pendingResults(state);

    finished.push({ spec, status, counters, rowCount: detail?.docs ?? 0 });
  }

  // The response counters are written before the result documents become searchable. Until the
  // deadline and during the grace after it, a poll only counts them; the rows are read once, when
  // all of them can be, or once the searchable count stopped moving for RESULTS_SETTLE_POLLS polls
  // (documents the agents reported can be lost before they are indexed).
  // Queries whose searchable count stopped moving: the rows that exist are all there will be.
  const settled = new Set<string>();
  if (!deadlinePassed || inGrace) {
    const queries: PollQuerySpec[] = [];
    let waiting = false;
    for (const { spec, rowCount } of finished) {
      const wanted = Math.min(rowCount, state.max_rows);
      if (wanted === 0) {
        queries.push(spec);
        continue;
      }

      let indexed: number;
      try {
        indexed = await countIndexedResults({
          contextManager,
          actionId: state.action_id,
          queryActionId: spec.action_id,
        });
      } catch (error) {
        if (isForbidden(error)) {
          return { type: 'failed', errorCode: OutputErrorCode.STATUS_UNREADABLE_FORBIDDEN };
        }

        logger.warn(
          `Live query ${state.action_id} results count failed: ${(error as Error).message}`
        );

        return pendingResults(state);
      }

      if (indexed >= wanted) {
        queries.push(spec);
        continue;
      }

      const stalledPolls = indexed === spec.indexed ? (spec.stalled_polls ?? 0) + 1 : 0;
      queries.push({ ...spec, indexed, stalled_polls: stalledPolls });
      if (stalledPolls < RESULTS_SETTLE_POLLS) {
        waiting = true;
      } else {
        settled.add(spec.action_id);
        logger.warn(
          `Live query ${state.action_id}: ${indexed} of ${wanted} result rows searchable and unchanged for ${stalledPolls} polls; reading what exists`
        );
      }
    }

    if (waiting) return pendingResults({ ...state, queries });
  }

  const results: QueryResult[] = [];
  for (const { spec, status, counters, rowCount } of finished) {
    const wanted = Math.min(rowCount, state.max_rows);
    let rows: ResultRow[] = [];
    let unreadable = false;
    if (rowCount > 0) {
      try {
        const collected = await collectResults({
          contextManager,
          actionId: state.action_id,
          queryActionId: spec.action_id,
          ecsKeys: spec.ecs_keys,
          rowCount,
          maxRows: state.max_rows,
          budget,
        });
        rows = collected.rows;

        if (collected.readFailed) {
          logger.warn(
            `Live query ${state.action_id} results read failed after ${rows.length} rows`
          );
          // The rows were countable a moment ago: read them again on the next poll. Once the grace
          // after the deadline is over there is no next poll, so the rows already read are reported
          // as cut short.
          if (!deadlinePassed || inGrace) return pendingResults(state);
          unreadable = true;
        }
      } catch (error) {
        if (isForbidden(error)) {
          return { type: 'failed', errorCode: OutputErrorCode.STATUS_UNREADABLE_FORBIDDEN };
        }

        logger.warn(
          `Live query ${state.action_id} results read failed: ${(error as Error).message}`
        );
        if (!deadlinePassed || inGrace) return pendingResults(state);
        unreadable = true;
      }

      // Judged right after this query's own read: `budget.exhausted` is shared across a pack's
      // queries and is set by the read that hit it, so a query read after the cut returns early
      // with no rows and counts as truncated, not incomplete. `max_rows` is excluded by the `min`.
      // The same sharing means missing rows in the query that hits the cut, or in a later one,
      // are reported as truncated: the byte budget is the first thing to read in `truncated`.
      if (!unreadable && rows.length < wanted && !budget.exhausted) {
        // The rows were counted as searchable a moment ago, so a short read is not final while a
        // later poll can still read them (the same retry as a failed read, bounded by the grace).
        // A query whose count stalled is final: those rows are all that exist.
        if ((!deadlinePassed || inGrace) && !settled.has(spec.action_id)) {
          return pendingResults(state);
        }

        logger.warn(
          `Live query ${state.action_id}: read ${rows.length} of ${wanted} counted rows; the rest were not searchable in time`
        );
        unreadable = true;
      }
    }

    results.push({
      query_id: spec.query_id,
      action_id: spec.action_id,
      status: unreadable ? statusForIncompleteRows(status) : status,
      agents: {
        total: state.agents_total,
        responded: counters.responded,
        pending: counters.pending,
        failed: counters.failed,
      },
      rows,
      row_count: rowCount,
      truncated: rows.length < rowCount,
      ...(unreadable ? { results_unreadable: true } : {}),
    });
  }

  return { type: 'done', results };
};
