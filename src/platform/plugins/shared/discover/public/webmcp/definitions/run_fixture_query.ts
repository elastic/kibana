/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type {
  ToolEffect,
  ToolErrorCode,
  ToolOutcome,
  WebmcpStart,
} from '@kbn/webmcp-plugin/public';
import { FetchStatus } from '../../application/types';
import { FIXTURE_QUERIES, FIXTURE_QUERY_IDS, FIXTURE_TIME_RANGE } from '../fixture_catalog';
import {
  encodeTarget,
  modeOf,
  targetMatches,
  type DiscoverToolContext,
  type DiscoverToolData,
} from '../tool_context';

const input = lazySchema(() =>
  z
    .object({
      /** From `discover_get_experiment_state`; rejected as stale if the tab changed since. */
      target: z.string().min(1),
      queryId: z.enum(FIXTURE_QUERY_IDS),
    })
    .strict()
);

const output = lazySchema(() =>
  z
    .object({
      /** The tab's target after the query ran; use it for the next call. */
      target: z.string(),
      queryId: z.enum(FIXTURE_QUERY_IDS),
      fetchStatus: z.literal('complete'),
      /** Rows Discover holds for this query (bounded by its sample size). */
      rows: z.number().int().nonnegative(),
      totalHits: z.number().int().nonnegative().optional(),
    })
    .strict()
);

export type RunFixtureQueryInput = z.infer<typeof input>;
export type RunFixtureQueryOutput = z.infer<typeof output>;

/** One query invocation at a time per tab (PRD limits), keyed by the tab's container. */
const inFlight = new WeakSet<DiscoverToolData>();

const POLL_MS = 25;
const REPLACEMENT_GRACE_MS = 50;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

/**
 * Wait for the fetch started by `runEsql` to get its own AbortController.
 * The container creates it asynchronously after dispatch (measured, G0), so
 * "changed from the pre-dispatch value" is the only reliable signal.
 */
const captureController = async (
  data: DiscoverToolData,
  before: AbortController | undefined,
  signal: AbortSignal
): Promise<AbortController | undefined> => {
  while (!signal.aborted) {
    const current = data.getAbortController();
    if (current && current !== before) return current;
    await sleep(POLL_MS, signal);
  }
  return undefined;
};

type Terminal = 'complete' | 'error' | 'superseded' | 'aborted' | 'signal';

/**
 * Wait for the captured request's terminal state. A completion counts only
 * while the captured controller is still the live, unaborted one (R5): a
 * superseded request's completion also drives `main$` to COMPLETE.
 */
const awaitTerminal = (
  data: DiscoverToolData,
  controller: AbortController,
  signal: AbortSignal
): Promise<Terminal> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (terminal: Terminal) => {
      if (settled) return;
      settled = true;
      subscription.unsubscribe();
      signal.removeEventListener('abort', onSignal);
      controller.signal.removeEventListener('abort', onControllerAbort);
      resolve(terminal);
    };
    const onSignal = () => finish('signal');
    // On abort, give the container a moment to install a replacement controller
    // before deciding between "superseded by another query" and "cancelled".
    const onControllerAbort = () => {
      setTimeout(
        () => finish(data.getAbortController() === controller ? 'aborted' : 'superseded'),
        REPLACEMENT_GRACE_MS
      );
    };
    signal.addEventListener('abort', onSignal, { once: true });
    controller.signal.addEventListener('abort', onControllerAbort, { once: true });
    const subscription = data.data$.main$.subscribe(({ fetchStatus }) => {
      if (data.getAbortController() !== controller) return finish('superseded');
      if (controller.signal.aborted) return finish('aborted');
      if (fetchStatus === FetchStatus.ERROR) return finish('error');
      if (fetchStatus === FetchStatus.COMPLETE) return finish('complete');
    });
    if (signal.aborted) finish('signal');
  });

const fail = (
  code: ToolErrorCode,
  effect: ToolEffect,
  message: string,
  hint?: string
): ToolOutcome<RunFixtureQueryOutput> => ({
  ok: false,
  code,
  effect,
  message,
  ...(hint ? { hint } : {}),
});

/**
 * `discover_run_fixture_query` (PRD, pilot scope): runs one catalog query in
 * the active ES|QL tab through Discover's own update + fetch path and reports
 * the matching request's terminal state. No mode switch, no tab creation,
 * no time-range change: those stay with the agent's browser tools.
 */
export const createRunFixtureQueryTool = (defineTool: WebmcpStart['defineTool']) =>
  defineTool<DiscoverToolContext, RunFixtureQueryInput, RunFixtureQueryOutput>({
    name: 'discover_run_fixture_query',
    description:
      'Run one query from the fixed fixture catalog in the active Discover tab and wait for it to ' +
      'finish. Requires the target token from discover_get_experiment_state, an ES|QL tab, and the ' +
      `fixture time range ${FIXTURE_TIME_RANGE.from} to ${FIXTURE_TIME_RANGE.to}. Query IDs: ` +
      `${FIXTURE_QUERY_IDS.join(', ')}. Returns the row count, not the rows.`,
    input,
    output,
    annotations: { readOnlyHint: false, consequentialHint: false },
    availability: (ctx) =>
      ctx.snapshot() && ctx.data()
        ? { status: 'available' }
        : { status: 'unavailable', reason: 'No active Discover tab.' },
    handler: async (ctx, { target, queryId }, { signal, markApplied }) => {
      const snapshot = ctx.snapshot();
      const data = ctx.data();
      if (!snapshot || !data) {
        return fail('unavailable', 'none', 'The Discover tab went away before the query ran.');
      }
      if (!targetMatches(target, snapshot)) {
        return fail(
          'stale_target',
          'none',
          'The tab or its state changed since the target was read.',
          'Call discover_get_experiment_state again and use the new target.'
        );
      }
      if (modeOf(snapshot.query) !== 'esql') {
        return fail(
          'unavailable',
          'none',
          'The active tab is not in ES|QL mode.',
          'Switch the tab to ES|QL with the browser tools, then read the state again.'
        );
      }
      const range = snapshot.timeRange;
      if (!range || range.from !== FIXTURE_TIME_RANGE.from || range.to !== FIXTURE_TIME_RANGE.to) {
        return fail(
          'unavailable',
          'none',
          'The tab is not on the fixture time range.',
          `Set the time range to ${FIXTURE_TIME_RANGE.from} – ${FIXTURE_TIME_RANGE.to}, then read the state again.`
        );
      }
      if (inFlight.has(data)) {
        return fail(
          'busy',
          'none',
          'A fixture query is already running in this tab.',
          'Wait for it to finish.'
        );
      }

      inFlight.add(data);
      try {
        const before = data.getAbortController();
        ctx.runEsql(FIXTURE_QUERIES[queryId].esql);
        markApplied();

        const controller = await captureController(data, before, signal);
        if (!controller) {
          return fail(
            'unknown_outcome',
            'applied',
            'The call ended before the query request started.'
          );
        }
        const terminal = await awaitTerminal(data, controller, signal);
        switch (terminal) {
          case 'complete': {
            const after = ctx.snapshot() ?? snapshot;
            const totalHits = data.data$.totalHits$.getValue().result;
            return {
              ok: true,
              data: {
                target: encodeTarget(after),
                queryId,
                fetchStatus: 'complete',
                rows: data.data$.documents$.getValue().result?.length ?? 0,
                ...(typeof totalHits === 'number' ? { totalHits } : {}),
              },
            };
          }
          case 'error':
            return fail(
              'query_failed',
              'applied',
              'Discover reported an error for the query.',
              'Inspect the tab for the error message.'
            );
          case 'superseded':
            return fail(
              'stale_target',
              'applied',
              'Another query replaced this one before it finished.',
              'Read the state again before retrying.'
            );
          case 'aborted':
            return fail(
              'unknown_outcome',
              'applied',
              'The query request was cancelled in Discover.'
            );
          case 'signal':
          default:
            return fail(
              'unknown_outcome',
              'applied',
              'The call ended while the query was still running.',
              'Read the state to see what happened.'
            );
        }
      } finally {
        inFlight.delete(data);
      }
    },
    examples: [
      // The conformance preset drives these with the fake context in the test file.
      {
        name: 'unknown query id',
        input: { target: 't', queryId: 'nope' },
        expect: { ok: false, code: 'invalid_input' },
      },
      {
        name: 'missing target',
        input: { queryId: 'fx_all' },
        expect: { ok: false, code: 'invalid_input' },
      },
    ],
  });
