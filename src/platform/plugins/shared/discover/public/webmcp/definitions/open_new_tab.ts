/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { WebmcpStart } from '@kbn/webmcp-plugin/public';
import { FetchStatus } from '../../application/types';
import { FIXTURE_TIME_RANGE } from '../fixture_catalog';
import { encodeTarget, targetMatches, type DiscoverToolContext } from '../tool_context';

const input = lazySchema(() =>
  z
    .object({
      /** From `discover_get_experiment_state`; proves the agent observed the current tab. */
      target: z.string().min(1),
    })
    .strict()
);

const output = lazySchema(() =>
  z
    .object({
      /** The new tab's target; use it for the next call. */
      target: z.string(),
      mode: z.literal('esql'),
      timeRange: z.object({ from: z.string(), to: z.string() }).strict(),
    })
    .strict()
);

export type OpenNewTabInput = z.infer<typeof input>;
export type OpenNewTabOutput = z.infer<typeof output>;

const POLL_MS = 25;

/**
 * `discover_open_new_tab`: opens a fresh Discover tab in ES|QL mode on the
 * fixture index and time range and makes it the active tab, the way
 * "New tab" followed by a query submit would. Added after the first dry
 * run showed arm B spending its browser round-trips on snapshot + click for
 * exactly this step.
 */
export const createOpenNewTabTool = (defineTool: WebmcpStart['defineTool']) =>
  defineTool<DiscoverToolContext, OpenNewTabInput, OpenNewTabOutput>({
    name: 'discover_open_new_tab',
    description:
      'Open a new Discover tab in ES|QL mode on the fixture index and the fixture time range, and ' +
      'make it the active tab. Requires the target token from discover_get_experiment_state. ' +
      'Returns the new tab’s target.',
    input,
    output,
    annotations: { readOnlyHint: false, consequentialHint: false },
    availability: (ctx) =>
      ctx.snapshot()
        ? { status: 'available' }
        : { status: 'unavailable', reason: 'No active Discover tab.' },
    handler: async (ctx, { target }, { signal, markApplied }) => {
      const before = ctx.snapshot();
      if (!before) {
        return {
          ok: false,
          code: 'unavailable',
          effect: 'none',
          message: 'The Discover tab went away.',
        };
      }
      if (!targetMatches(target, before)) {
        return {
          ok: false,
          code: 'stale_target',
          effect: 'none',
          message: 'The tab or its state changed since the target was read.',
          hint: 'Call discover_get_experiment_state again and use the new target.',
        };
      }
      ctx.openEsqlTab('FROM webmcp_fixture', { ...FIXTURE_TIME_RANGE });
      markApplied();

      // The new tab becomes active asynchronously and then runs its initial fetch.
      // Return only once that fetch has settled, so a query dispatched right after
      // this call is not superseded by the tab's own initialization.
      while (!signal.aborted) {
        const now = ctx.snapshot();
        const settled =
          now?.fetchStatus === FetchStatus.COMPLETE || now?.fetchStatus === FetchStatus.ERROR;
        if (now && now.tabId !== before.tabId && settled) {
          return {
            ok: true,
            data: { target: encodeTarget(now), mode: 'esql', timeRange: { ...FIXTURE_TIME_RANGE } },
          };
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, POLL_MS);
          signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
        });
      }
      return {
        ok: false,
        code: 'unknown_outcome',
        effect: 'applied',
        message: 'The call ended before the new tab became active.',
        hint: 'Read the state to see which tab is active now.',
      };
    },
    examples: [
      { name: 'missing target', input: {}, expect: { ok: false, code: 'invalid_input' } },
      {
        name: 'wrong target',
        input: { target: 'nope' },
        expect: { ok: false, code: 'stale_target' },
      },
    ],
  });
