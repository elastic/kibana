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
import {
  awaitTerminal,
  captureController,
  releaseTab,
  tryAcquireTab,
  waitFor,
} from '../request_correlation';
import { encodeTarget, targetMatches, type DiscoverToolContext } from '../tool_context';

/** An ISO-8601 instant or a Kibana date-math expression such as `now-15m` or `now/d`. */
const TIME_EXPRESSION =
  /^(now([+-]\d+[smhdwMy])*(\/[smhdwMy])?|\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?)$/;

const input = lazySchema(() =>
  z
    .object({
      /** From `discover_get_experiment_state`; rejected as stale if the tab changed since. */
      target: z.string().min(1),
      from: z.string().regex(TIME_EXPRESSION, 'ISO-8601 instant or date math such as now-15m'),
      to: z.string().regex(TIME_EXPRESSION, 'ISO-8601 instant or date math such as now'),
    })
    .strict()
);

const output = lazySchema(() =>
  z
    .object({
      /** The tab's target after the change; use it for the next call. */
      target: z.string(),
      timeRange: z.object({ from: z.string(), to: z.string() }).strict(),
      fetchStatus: z.enum(['complete', 'unchanged']),
    })
    .strict()
);

export type SetTimeRangeInput = z.infer<typeof input>;
export type SetTimeRangeOutput = z.infer<typeof output>;

const fail = (
  code: ToolErrorCode,
  effect: ToolEffect,
  message: string,
  hint?: string
): ToolOutcome<SetTimeRangeOutput> => ({
  ok: false,
  code,
  effect,
  message,
  ...(hint ? { hint } : {}),
});

/** How long to wait for the time filter change to show up in the tab's state. */
const RANGE_APPLY_TIMEOUT_MS = 5_000;

/**
 * `discover_set_time_range`: sets the time filter the way the time picker's
 * update does and waits for the refetch Discover triggers on its own. Added
 * in the protocol v2 draft so an agent can reach the fixture range without
 * driving the time picker.
 */
export const createSetTimeRangeTool = (defineTool: WebmcpStart['defineTool']) =>
  defineTool<DiscoverToolContext, SetTimeRangeInput, SetTimeRangeOutput>({
    name: 'discover_set_time_range',
    description:
      'Set the active Discover tab’s time range (ISO-8601 instants or date math such as now-15m) ' +
      'and wait for the refetch to finish. Requires the target token from ' +
      'discover_get_experiment_state. Returns the new target.',
    input,
    output,
    annotations: { readOnlyHint: false, consequentialHint: false },
    availability: (ctx) =>
      ctx.snapshot() && ctx.data()
        ? { status: 'available' }
        : { status: 'unavailable', reason: 'No active Discover tab.' },
    handler: async (ctx, { target, from, to }, { signal, markApplied }) => {
      const snapshot = ctx.snapshot();
      const data = ctx.data();
      if (!snapshot || !data) {
        return fail('unavailable', 'none', 'The Discover tab went away before the range was set.');
      }
      if (!targetMatches(target, snapshot)) {
        return fail(
          'stale_target',
          'none',
          'The tab or its state changed since the target was read.',
          'Call discover_get_experiment_state again and use the new target.'
        );
      }
      const current = snapshot.timeRange;
      if (current && current.from === from && current.to === to) {
        return {
          ok: true,
          data: {
            target: encodeTarget(snapshot),
            timeRange: { from, to },
            fetchStatus: 'unchanged',
          },
        };
      }
      if (!tryAcquireTab(data)) {
        return fail(
          'busy',
          'none',
          'A query is already running in this tab.',
          'Wait for it to finish.'
        );
      }

      try {
        const before = data.getAbortController();
        ctx.setTimeRange({ from, to });
        markApplied();

        const applied = await waitFor(
          () => {
            const now = ctx.snapshot();
            return now?.timeRange?.from === from && now?.timeRange?.to === to ? now : undefined;
          },
          signal,
          RANGE_APPLY_TIMEOUT_MS
        );
        if (!applied) {
          return fail(
            'unknown_outcome',
            'applied',
            'The time range did not show up in the tab’s state.'
          );
        }
        // Discover refetches on a time filter change; follow that request to its end.
        const controller = await captureController(data, before, signal);
        if (!controller) {
          return fail('unknown_outcome', 'applied', 'The call ended before the refetch started.');
        }
        const terminal = await awaitTerminal(data, controller, signal);
        if (terminal === 'complete' || terminal === 'error') {
          const after = ctx.snapshot() ?? applied;
          return terminal === 'complete'
            ? {
                ok: true,
                data: {
                  target: encodeTarget(after),
                  timeRange: { from, to },
                  fetchStatus: 'complete',
                },
              }
            : fail(
                'query_failed',
                'applied',
                'Discover reported an error for the refetch.',
                'Inspect the tab for the error message.'
              );
        }
        return terminal === 'superseded'
          ? fail(
              'stale_target',
              'applied',
              'Another query replaced the refetch before it finished.',
              'Read the state again before retrying.'
            )
          : fail(
              'unknown_outcome',
              'applied',
              'The call ended while the refetch was still running.',
              'Read the state to see what happened.'
            );
      } finally {
        releaseTab(data);
      }
    },
    examples: [
      {
        name: 'missing target',
        input: { from: 'now-15m', to: 'now' },
        expect: { ok: false, code: 'invalid_input' },
      },
      {
        name: 'bad expression',
        input: { target: 't', from: 'yesterday', to: 'now' },
        expect: { ok: false, code: 'invalid_input' },
      },
      {
        name: 'wrong target',
        input: { target: 'nope', from: 'now-15m', to: 'now' },
        expect: { ok: false, code: 'stale_target' },
      },
    ],
  });
