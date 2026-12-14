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
import { encodeTarget, modeOf, queryText, type DiscoverToolContext } from '../tool_context';

const input = lazySchema(() => z.object({}).strict());

const output = lazySchema(() =>
  z
    .object({
      /** Present this back to tools that change state; opaque. */
      target: z.string(),
      mode: z.enum(['esql', 'dataView']),
      /** The tab's current query text (ES|QL, or the KQL/Lucene text in dataView mode). */
      query: z.string(),
      timeRange: z.object({ from: z.string(), to: z.string() }).strict().optional(),
      fetchStatus: z.enum(FetchStatus),
    })
    .strict()
);

export type GetExperimentStateInput = z.infer<typeof input>;
export type GetExperimentStateOutput = z.infer<typeof output>;

/**
 * `discover_get_experiment_state` (PRD, pilot scope): an allowlisted summary
 * of the active tab plus the target token: mode, the current query text, the
 * time range and fetch status. No document contents or URLs. The query text
 * is included at the owner's request (the pilot runs on synthetic data).
 */
export const createGetExperimentStateTool = (defineTool: WebmcpStart['defineTool']) =>
  defineTool<DiscoverToolContext, GetExperimentStateInput, GetExperimentStateOutput>({
    name: 'discover_get_experiment_state',
    description:
      'Read the active Discover tab: query mode (esql or dataView), the current query text, ' +
      'the time range, the fetch status of the current query, and an opaque target token to ' +
      'pass to tools that change state. Takes no input. Returns no documents.',
    input,
    output,
    annotations: { readOnlyHint: true },
    availability: (ctx) =>
      ctx.snapshot()
        ? { status: 'available' }
        : { status: 'unavailable', reason: 'No active Discover tab to read.' },
    handler: (ctx) => {
      const snapshot = ctx.snapshot();
      if (!snapshot) {
        return {
          ok: false,
          code: 'unavailable',
          effect: 'none',
          message: 'The Discover tab went away before the state could be read.',
        };
      }
      return {
        ok: true,
        data: {
          target: encodeTarget(snapshot),
          mode: modeOf(snapshot.query),
          query: queryText(snapshot.query),
          ...(snapshot.timeRange
            ? { timeRange: { from: snapshot.timeRange.from, to: snapshot.timeRange.to } }
            : {}),
          fetchStatus: snapshot.fetchStatus,
        },
      };
    },
    examples: [{ name: 'reads the active tab', input: {}, expect: { ok: true } }],
  });
