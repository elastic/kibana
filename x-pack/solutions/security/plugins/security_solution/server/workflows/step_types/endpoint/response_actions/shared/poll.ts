/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { PollHandlerContext } from '@kbn/workflows-extensions/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { ACTION_DETAILS_ROUTE } from '../../../../../../common/endpoint/constants';
import { RESPONSE_ACTION_AGENT_TYPE } from '../../../../../../common/endpoint/service/response_actions/constants';
import { RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import type { ActionDetails } from '../../../../../../common/endpoint/types/actions';
import {
  toEndpointResults,
  deriveStepStatus,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/helpers';
import type {
  ResponseActionStepCommonInput,
  ResponseActionStepOutput,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import {
  RESPONSE_ACTION_STEP_POLL_POLICY,
  RESPONSE_ACTION_STEP_RESULT_FIELDS_BUDGET_BYTES,
} from '../poll_settings';
import type { ResponseActionStepEndpointStatus } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { RESPONSE_ACTION_API_HEADERS } from './dispatch';
import type { ResponseActionStepState, responseActionStepStateSchema } from './dispatch';
import { buildFallbackResults, buildTerminalOutput } from './outputs';

/**
 * The engine ignores a `nextPollDelayMs` of 0, so this is the smallest delay that still overrides the policy.
 * Used once the deadline has passed, so the terminal poll runs now instead of after a full backoff interval.
 */
const POLL_NOW_MS = 1;

/**
 * Keeps the wait bounded by `wait_timeout`: once less than the policy's longest delay is left, poll at least
 * every `initialMs` and land on the deadline instead of sleeping past it. `undefined` uses the poll policy.
 */
export const nextPollDelayMs = (deadlineAt: string): number | undefined => {
  const remaining = Date.parse(deadlineAt) - Date.now();
  if (!(remaining > 0)) return POLL_NOW_MS;
  if (remaining >= RESPONSE_ACTION_STEP_POLL_POLICY.maxMs) return undefined;
  return Math.min(remaining, RESPONSE_ACTION_STEP_POLL_POLICY.initialMs);
};

/**
 * Delay before the first poll. The policy's first delay is at most `initialMs`, so it is used whenever that
 * fits before the deadline. With less time left, poll no later than the policy's shortest first delay
 * (`initialMs / 2`) so a short `wait_timeout` still gets a poll before the one at the deadline.
 */
export const firstPollDelayMs = (deadlineAt: string): number | undefined => {
  const remaining = Date.parse(deadlineAt) - Date.now();
  if (!(remaining > 0)) return POLL_NOW_MS;
  if (remaining >= RESPONSE_ACTION_STEP_POLL_POLICY.initialMs) return undefined;
  return Math.min(remaining, RESPONSE_ACTION_STEP_POLL_POLICY.initialMs / 2);
};

/**
 * Per-host results to keep in step state, so a failed final poll does not lose hosts that already confirmed,
 * or why a host failed. The error is shortened so state stays small with many hosts.
 */
const toStateResults = (
  results: ResponseActionStepOutput['results']
): NonNullable<ResponseActionStepState['last_results']> =>
  results.map(({ error, ...result }) =>
    error === undefined
      ? result
      : { ...result, error: error.slice(0, RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH) }
  );

interface PollContinuation {
  state?: ResponseActionStepState;
  nextPollDelayMs?: number;
}

export interface ResultFieldsBudget {
  remainingBytes: number;
}

export interface ToResultFieldsContext {
  status: ResponseActionStepEndpointStatus;
  budget: ResultFieldsBudget;
  actionId: string;
  endpointId: string;
}

/** Extra per-host fields read from the agent output on the terminal poll. */
export type ToResultFields<
  T extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> = (outputContent: unknown, context: ToResultFieldsContext) => T;

export const pollResponseAction = async (
  {
    contextManager,
    logger,
    state,
    input,
    attempt,
    abortSignal,
  }: Pick<
    PollHandlerContext<
      z.ZodType<ResponseActionStepCommonInput>,
      z.ZodObject,
      typeof responseActionStepStateSchema
    >,
    'contextManager' | 'logger' | 'state' | 'input' | 'attempt' | 'abortSignal'
  >,
  { stepId, toResultFields }: { stepId: string; toResultFields?: ToResultFields }
): Promise<{ output: ResponseActionStepOutput } | PollContinuation> => {
  try {
    if (!state) {
      logger.error(`${stepId}: missing response action state`);
      return {
        output: buildTerminalOutput({
          status: 'failed',
          errorCode: 'ACTION_NOT_VISIBLE',
          actionIds: [],
          startedAt: new Date().toISOString(),
          results: buildFallbackResults({
            endpoint_ids: input.endpoint_ids,
            dispatched_endpoint_ids: input.endpoint_ids,
          }),
        }),
      };
    }
    const { body } = await contextManager.callKibanaApi<{ data?: Partial<ActionDetails> }>({
      method: 'GET',
      path: ACTION_DETAILS_ROUTE.replace('{action_id}', encodeURIComponent(state.action_id)),
      headers: { ...RESPONSE_ACTION_API_HEADERS },
    });
    // Checked after the read: a slow response that crosses the deadline must end the step, not schedule
    // another poll.
    const deadlinePassed = !(Date.now() < Date.parse(state.deadline_at));
    const data = body?.data;
    if (!data || !Array.isArray(data.agents)) throw new Error('Unusable action details response');
    const { agents, agentState, hosts, agentType } = data;
    const results = toEndpointResults(
      {
        agents,
        agentState: agentState ?? {},
        hosts: hosts ?? {},
        agentType:
          RESPONSE_ACTION_AGENT_TYPE.find((supported) => supported === agentType) ?? 'endpoint',
      },
      state.endpoint_ids
    );
    const status = deriveStepStatus(results, deadlinePassed);
    if (!status) {
      return {
        state: { ...state, last_results: toStateResults(results) },
        nextPollDelayMs: nextPollDelayMs(state.deadline_at),
      };
    }
    const budget = { remainingBytes: RESPONSE_ACTION_STEP_RESULT_FIELDS_BUDGET_BYTES };
    return {
      output: buildTerminalOutput({
        status,
        actionIds: [state.action_id],
        startedAt: state.started_at,
        results: toResultFields
          ? results.map((result) => {
              const content = data.outputs?.[result.endpoint_id]?.content;
              return result.status !== 'dropped' && content !== undefined
                ? {
                    ...toResultFields(content, {
                      status: result.status,
                      budget,
                      actionId: state.action_id,
                      endpointId: result.endpoint_id,
                    }),
                    ...result,
                  }
                : result;
            })
          : results,
      }),
    };
  } catch (error) {
    // A cancelled workflow aborts the in-flight GET. Scheduling another poll here would make the engine
    // persist the step as WAITING before it checks the abort, so let the engine handle the error instead.
    if (abortSignal?.aborted) throw error;
    const results =
      state?.last_results ??
      buildFallbackResults(
        state ?? { endpoint_ids: input.endpoint_ids, dispatched_endpoint_ids: input.endpoint_ids }
      );
    const terminal = (
      status: ResponseActionStepOutput['status'],
      errorCode?: ResponseActionStepOutput['error_code']
    ) => ({
      output: buildTerminalOutput({
        status,
        errorCode,
        actionIds: state ? [state.action_id] : [],
        startedAt: state?.started_at ?? new Date().toISOString(),
        results,
      }),
    });
    // Coupled to workflows_execution_engine/server/lib/call_kibana_api.ts; the class is not exported.
    if (
      error instanceof Error &&
      error.name === 'CallKibanaApiResponseTooLargeError' &&
      'limitBytes' in error
    ) {
      logger.warn(
        `${stepId}: action ${state?.action_id ?? 'unknown'} results exceed the response limit`
      );
      return terminal(
        results.some(({ status }) => status === 'success') ? 'partial' : 'failed',
        'RESULT_TOO_LARGE'
      );
    }
    if (error instanceof KibanaApiCallError) {
      // A host that already confirmed stays confirmed: report `partial`, as the status rules do.
      const unreadableStatus = results.some(({ status }) => status === 'success')
        ? 'partial'
        : 'failed';
      if (error.status === 404) return terminal(unreadableStatus, 'ACTION_NOT_VISIBLE');
      if (error.status === 401 || error.status === 403) {
        return terminal(unreadableStatus, 'STATUS_UNREADABLE_FORBIDDEN');
      }
    }
    logger.warn(
      `${stepId}: action ${state?.action_id ?? 'unknown'}, poll attempt ${attempt}: ${error instanceof Error ? error.message : 'Unknown poll error'}`
    );
    if (state && Date.now() < Date.parse(state.deadline_at)) {
      return { nextPollDelayMs: nextPollDelayMs(state.deadline_at) };
    }
    return terminal(deriveStepStatus(results, true) ?? 'failed');
  }
};
