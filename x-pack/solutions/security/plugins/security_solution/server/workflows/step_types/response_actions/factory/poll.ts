/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { PollHandlerContext } from '@kbn/workflows-extensions/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import { ACTION_DETAILS_ROUTE } from '../../../../../common/endpoint/constants';
import { RESPONSE_ACTION_AGENT_TYPE } from '../../../../../common/endpoint/service/response_actions/constants';
import type { ActionDetails } from '../../../../../common/endpoint/types/actions';
import {
  toEndpointResults,
  deriveStepStatus,
} from '../../../../../common/workflows/step_types/response_actions/helpers';
import type {
  ResponseActionStepCommonInput,
  ResponseActionStepEndpointResult,
  ResponseActionStepOutput,
} from '../../../../../common/workflows/step_types/response_actions/schemas';
import { isResponseActionStepSharedResultKey } from '../../../../../common/workflows/step_types/response_actions/schemas';
import { RESPONSE_ACTION_STEP_POLL_POLICY } from '../poll_settings';
import { RESPONSE_ACTION_API_HEADERS } from './dispatch';
import type { ResponseActionStepState, responseActionStepStateSchema } from './dispatch';
import { buildFallbackResults, buildTerminalOutput } from './outputs';

/**
 * Keeps the wait bounded by `wait_timeout`: once less than the policy's longest delay is left, poll at least
 * every `initialMs` and land on the deadline instead of sleeping past it. `undefined` uses the poll policy.
 */
export const nextPollDelayMs = (deadlineAt: string): number | undefined => {
  const remaining = Date.parse(deadlineAt) - Date.now();
  if (!(remaining > 0) || remaining >= RESPONSE_ACTION_STEP_POLL_POLICY.maxMs) return undefined;
  return Math.min(remaining, RESPONSE_ACTION_STEP_POLL_POLICY.initialMs);
};

interface PollContinuation {
  state?: ResponseActionStepState;
  nextPollDelayMs?: number;
}

export interface ResponseActionStepResultFieldsArgs<TInput extends ResponseActionStepCommonInput> {
  result: ResponseActionStepEndpointResult;
  actionDetails: Partial<ActionDetails>;
  input: TInput;
}

/** Type-erased form of a spec's `toResultFields`; the spec types its return against its output schema. */
export type ResponseActionStepResultFieldsHook<TInput extends ResponseActionStepCommonInput> = (
  args: ResponseActionStepResultFieldsArgs<TInput>
) => object | undefined;

const addResultFields = <TInput extends ResponseActionStepCommonInput>(
  results: ResponseActionStepEndpointResult[],
  actionDetails: Partial<ActionDetails>,
  input: TInput,
  toResultFields: ResponseActionStepResultFieldsHook<TInput>,
  onError: (endpointId: string, message: string) => void
): ResponseActionStepEndpointResult[] =>
  results.map((result) => {
    try {
      const fields = toResultFields({ result: { ...result }, actionDetails, input });
      // Optional shared keys must stay absent when the action has no value for them.
      const extraFields = Object.fromEntries(
        Object.entries(fields ?? {}).filter(([key]) => !isResponseActionStepSharedResultKey(key))
      );
      return { ...extraFields, ...result };
    } catch (error) {
      onError(
        result.endpoint_id,
        error instanceof Error ? error.message : 'Unknown result fields error'
      );
      return result;
    }
  });

/**
 * Keeps the declared output schema truthful: a host whose extra fields fail it falls back to its shared
 * fields only. The workflow engine does not validate step outputs itself.
 */
const dropInvalidResultFields = (
  output: ResponseActionStepOutput,
  sharedResults: ResponseActionStepEndpointResult[],
  outputSchema: z.ZodType<ResponseActionStepOutput>,
  onError: (endpointId: string, message: string) => void
): ResponseActionStepOutput => {
  // Return the parsed value, not `output`: the schema strips keys it does not declare, so undeclared
  // fields from the hook never reach the step output.
  const parsed = outputSchema.safeParse(output);
  if (parsed.success) return parsed.data;
  const invalidFields = new Map<number, string[]>();
  for (const { path } of parsed.error.issues) {
    const [root, index, field] = path;
    if (root === 'results' && typeof index === 'number') {
      invalidFields.set(index, [...(invalidFields.get(index) ?? []), String(field ?? '')]);
    }
  }
  const fallback: ResponseActionStepOutput = {
    ...output,
    results: output.results.map((result, index) => {
      const fields = invalidFields.get(index);
      if (!fields) return result;
      onError(result.endpoint_id, `invalid fields ${fields.join(', ')}`);
      return sharedResults[index];
    }),
  };
  const reparsed = outputSchema.safeParse(fallback);
  return reparsed.success ? reparsed.data : fallback;
};

/** Adds the hook's per-host fields to a terminal output, then drops any that fail the output schema. */
const withResultFields = <TInput extends ResponseActionStepCommonInput>(
  output: ResponseActionStepOutput,
  {
    actionDetails,
    input,
    toResultFields,
    outputSchema,
    onError,
  }: {
    actionDetails: Partial<ActionDetails>;
    input: TInput;
    toResultFields: ResponseActionStepResultFieldsHook<TInput> | undefined;
    outputSchema: z.ZodType<ResponseActionStepOutput>;
    onError: (endpointId: string, message: string) => void;
  }
): ResponseActionStepOutput =>
  toResultFields
    ? dropInvalidResultFields(
        {
          ...output,
          results: addResultFields(output.results, actionDetails, input, toResultFields, onError),
        },
        output.results,
        outputSchema,
        onError
      )
    : output;

export const pollResponseAction = async <TInput extends ResponseActionStepCommonInput>(
  {
    contextManager,
    logger,
    state,
    input,
    attempt,
  }: Pick<
    PollHandlerContext<z.ZodType<TInput>, z.ZodObject, typeof responseActionStepStateSchema>,
    'contextManager' | 'logger' | 'state' | 'input' | 'attempt'
  >,
  {
    stepId,
    outputSchema,
    toResultFields,
  }: {
    stepId: string;
    outputSchema: z.ZodType<ResponseActionStepOutput>;
    toResultFields?: ResponseActionStepResultFieldsHook<TInput>;
  }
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
    const deadlinePassed = !(Date.now() < Date.parse(state.deadline_at));
    const { body } = await contextManager.callKibanaApi<{ data?: Partial<ActionDetails> }>({
      method: 'GET',
      path: ACTION_DETAILS_ROUTE.replace('{action_id}', encodeURIComponent(state.action_id)),
      headers: { ...RESPONSE_ACTION_API_HEADERS },
    });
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
        // Kept so a failed final poll does not lose hosts that already confirmed.
        state: { ...state, last_results: results.map(({ error: _error, ...result }) => result) },
        nextPollDelayMs: nextPollDelayMs(state.deadline_at),
      };
    }
    const output = buildTerminalOutput({
      status,
      actionIds: [state.action_id],
      startedAt: state.started_at,
      results,
    });
    return {
      output: withResultFields(output, {
        actionDetails: data,
        input,
        toResultFields,
        outputSchema,
        onError: (endpointId, message) =>
          logger.warn(
            `${stepId}: action ${state.action_id}, result fields for ${endpointId}: ${message}`
          ),
      }),
    };
  } catch (error) {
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
    if (error instanceof KibanaApiCallError) {
      if (error.status === 404) return terminal('failed', 'ACTION_NOT_VISIBLE');
      if ([401, 403].includes(error.status))
        return terminal('failed', 'STATUS_UNREADABLE_FORBIDDEN');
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
