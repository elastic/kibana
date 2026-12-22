/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPollServerStepDefinition } from '@kbn/workflows-extensions/server';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEFAULT_MAX_ROWS,
  DEFAULT_WAIT_MS,
  MAX_WAIT_MS,
  OUTPUT_BUDGET_BYTES,
  POLL_CEILINGS,
  POLL_POLICY,
} from '../../../../common/workflows/contract/budget';
import { OutputErrorCode } from '../../../../common/workflows/contract/error_codes';
import { runQueryStepCommonDefinition } from '../../../../common/workflows/step_types/run_query/run_query_common';
import type { RunQueryOutput } from '../../../../common/workflows/step_types/run_query/run_query_common';
import { runQueryInputSchema } from '../../../../common/workflows/step_types/run_query/run_query_common';
import { parseStepInput } from '../../lib/errors';
import { dispatchLiveQuery, readLiveQuery } from '../../lib/live_query';
import { statusForDroppedAgents, parseWaitTimeoutMs } from '../../lib/poll_contract';
import { assertCanReadLiveQueries, resolveTarget } from '../../lib/preflight';
import { resolveSavedQuery, type ResolvedSavedQuery } from '../../lib/resolve_saved_query';

const stateSchema = lazySchema(() =>
  z.object({
    action_id: z.string(),
    dropped_agent_ids: z.array(z.string()).optional(),
    deadline: z.string(),
    max_rows: z.number(),
    agents_total: z.number(),
    queries: z.array(
      z.object({
        query_id: z.string(),
        action_id: z.string(),
        ecs_keys: z.array(z.string()),
        indexed: z.number().optional(),
        stalled_polls: z.number().optional(),
      })
    ),
    deadline_read_failures: z.number().optional(),
  })
);

const dispatchFields = (savedQuery: ResolvedSavedQuery) => ({
  query: savedQuery.query,
  ecs_mapping: savedQuery.ecs_mapping,
  saved_query_id: savedQuery.id,
  ...(savedQuery.timeout ? { timeout: savedQuery.timeout } : {}),
});

const failedOutput = (
  errorCode: RunQueryOutput['error_code'],
  agentsTotal: number,
  actionId?: string,
  droppedAgentIds: string[] = []
): RunQueryOutput => ({
  status: 'failed',
  error_code: errorCode,
  dropped_agent_ids: droppedAgentIds,
  ...(actionId ? { action_id: actionId } : {}),
  agents: { total: agentsTotal, responded: 0, pending: agentsTotal, failed: 0 },
  rows: [],
  row_count: 0,
  truncated: false,
});

export const runQueryStepDefinition = createPollServerStepDefinition({
  ...runQueryStepCommonDefinition,
  stateSchema,
  start: async (context) => {
    const { contextManager, logger } = context;
    const input = parseStepInput(runQueryInputSchema, context.input);

    // `start` is not idempotent: the dispatch has no idempotency key, so if the engine re-runs it
    // (a step-level `timeout` or `on-failure.retry`), the query is dispatched twice. A crash does
    // not re-run it: the execution fails instead.
    const { target, agentCount } = await resolveTarget(contextManager, input, logger);
    // Fails closed without saved-query read: the step validates the stored SQL (no `{{…}}`
    // placeholders, exactly one match) before anything reaches the agents, and never sends a
    // bare `saved_query_id` the caller could not read.
    const savedQuery = await resolveSavedQuery(contextManager, input.saved_query);
    await assertCanReadLiveQueries(contextManager);

    const dispatched = await dispatchLiveQuery({
      contextManager,
      logger,
      fields: dispatchFields(savedQuery),
      target,
    });
    if (dispatched.type === 'unconfirmed') {
      return {
        output: failedOutput(OutputErrorCode.DISPATCH_UNCONFIRMED, agentCount),
      };
    }

    return {
      state: {
        action_id: dispatched.actionId,
        dropped_agent_ids: dispatched.droppedAgentIds,
        deadline: new Date(
          Date.now() +
            parseWaitTimeoutMs(input.wait_timeout, {
              defaultMs: DEFAULT_WAIT_MS,
              maxMs: MAX_WAIT_MS,
            })
        ).toISOString(),
        max_rows: input.max_rows ?? DEFAULT_MAX_ROWS,
        agents_total: dispatched.agentsTotal,
        queries: [
          {
            query_id: input.saved_query,
            action_id: dispatched.queries[0].action_id,
            ecs_keys: Object.keys(savedQuery.ecs_mapping ?? {}),
          },
        ],
      },
    };
  },
  poll: async (context) => {
    const { state, contextManager, logger } = context;
    if (!state) {
      throw new Error('Poll ran before start() seeded durable state.');
    }

    const reading = await readLiveQuery({
      contextManager,
      logger,
      state,
      budget: { remainingBytes: OUTPUT_BUDGET_BYTES, exhausted: false },
    });
    if (reading.type === 'pending') {
      return {
        state: reading.state,
        ...(reading.nextPollDelayMs ? { nextPollDelayMs: reading.nextPollDelayMs } : {}),
      };
    }

    const droppedAgentIds = state.dropped_agent_ids ?? [];
    if (reading.type === 'failed') {
      return {
        output: failedOutput(
          reading.errorCode,
          state.agents_total,
          state.action_id,
          droppedAgentIds
        ),
      };
    }

    const [
      { status, agents, rows, row_count: rowCount, truncated, results_unreadable: unreadable },
    ] = reading.results;

    return {
      output: {
        status: statusForDroppedAgents(status, droppedAgentIds),
        dropped_agent_ids: droppedAgentIds,
        action_id: state.action_id,
        agents,
        rows,
        row_count: rowCount,
        truncated,
        ...(unreadable ? { error_code: OutputErrorCode.RESULTS_UNREADABLE } : {}),
      },
    };
  },
  policy: POLL_POLICY,
  ceilings: POLL_CEILINGS,
});
