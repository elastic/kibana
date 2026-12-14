/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import {
  RESPONSE_ACTION_ID_MAX_LENGTH,
  RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE,
} from '../../../../../../common/endpoint/service/response_actions/constants';
import {
  RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH,
  RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { responseActionStepEndpointResultSchema } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import type { ResponseActionStepOutput } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import { BASE_ENDPOINT_ACTION_ROUTE } from '../../../../../../common/endpoint/constants';
import type { ActionDetails } from '../../../../../../common/endpoint/types/actions';
import type { ValidatedResponseActionInput } from './validate_input';
import type { DispatchErrorRule } from './errors';
import { mapDispatchError, toResponseActionExecutionError } from './errors';
import { buildUnconfirmedOutput } from './outputs';

/**
 * Pins the public endpoint action routes' version. Without it, Core resolves a public route's version from
 * config (oldest on ESS, newest on serverless), so a second route version would change the response shape
 * the step parses after the action was already created.
 */
export const RESPONSE_ACTION_API_HEADERS = { 'elastic-api-version': '2023-10-31' } as const;

export const responseActionStepStateSchema = lazySchema(() =>
  z.object({
    action_id: z.string().min(1).max(RESPONSE_ACTION_ID_MAX_LENGTH),
    started_at: z.string().max(RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH),
    deadline_at: z.string().max(RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH),
    endpoint_ids: z
      .array(z.string().max(RESPONSE_ACTION_ID_MAX_LENGTH))
      .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    dispatched_endpoint_ids: z
      .array(z.string().max(RESPONSE_ACTION_ID_MAX_LENGTH))
      .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    /** Per-host results from the last successful poll, with `error` shortened, kept for a failed final poll. */
    last_results: z
      .array(
        responseActionStepEndpointResultSchema.extend({
          error: z.string().max(RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH).optional(),
        })
      )
      .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE)
      .optional(),
  })
);
export type ResponseActionStepState = z.infer<typeof responseActionStepStateSchema>;
export type DispatchOutcome =
  | { kind: 'dispatched'; state: ResponseActionStepState }
  | { kind: 'unconfirmed'; output: ResponseActionStepOutput }
  | { kind: 'rejected'; error: ExecutionError };

/**
 * Asks the action list route whether the run's user can read the response actions history, which the poll
 * needs to read the outcome. Without it the action would be sent and the step would end `failed` /
 * `STATUS_UNREADABLE_FORBIDDEN` for a host that is most likely already acted on. The route stays the only
 * authority. Only a 401/403 refuses: any other probe failure falls through, and the dispatch decides.
 */
const probeHistoryReadAccess = async (
  { contextManager }: Pick<StepHandlerContext, 'contextManager'>,
  stepId: string
): Promise<ExecutionError | undefined> => {
  try {
    await contextManager.callKibanaApi({
      method: 'GET',
      path: BASE_ENDPOINT_ACTION_ROUTE,
      headers: { ...RESPONSE_ACTION_API_HEADERS },
      query: { page: 1, pageSize: 1 },
    });
  } catch (error) {
    if (error instanceof KibanaApiCallError && (error.status === 401 || error.status === 403)) {
      return toResponseActionExecutionError(
        'MISSING_PRIVILEGE',
        `${stepId} needs Response Actions History (Read) to report the outcome (HTTP ${error.status}). No action was created.`,
        { privilege: 'canReadActionsLogManagement', status: error.status }
      );
    }
  }
  return undefined;
};

export const dispatchResponseAction = async (
  { contextManager, logger }: Pick<StepHandlerContext, 'contextManager' | 'logger'>,
  {
    path,
    stepId,
    privilege,
    input,
    errorRules,
  }: {
    path: string;
    stepId: string;
    privilege: string;
    input: ValidatedResponseActionInput;
    errorRules?: readonly DispatchErrorRule[];
  }
): Promise<DispatchOutcome> => {
  const historyError = await probeHistoryReadAccess({ contextManager }, stepId);
  if (historyError) return { kind: 'rejected', error: historyError };

  const startedAt = new Date().toISOString();
  try {
    const { body } = await contextManager.callKibanaApi<{ data?: Partial<ActionDetails> }>({
      method: 'POST',
      path,
      headers: { ...RESPONSE_ACTION_API_HEADERS },
      body: input.body,
    });
    const data = body?.data;
    if (
      typeof data?.id === 'string' &&
      data.id.length > 0 &&
      data.id.length <= RESPONSE_ACTION_ID_MAX_LENGTH
    ) {
      return {
        kind: 'dispatched',
        state: {
          action_id: data.id,
          started_at: startedAt,
          deadline_at: new Date(Date.parse(startedAt) + input.waitMs).toISOString(),
          endpoint_ids: input.endpointIds,
          dispatched_endpoint_ids: Array.isArray(data.agents)
            ? data.agents
                .filter((id) => typeof id === 'string')
                .slice(0, RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE)
                .map((id) => id.slice(0, RESPONSE_ACTION_ID_MAX_LENGTH))
            : input.endpointIds,
        },
      };
    }
    logger.warn(`${stepId}: dispatch unconfirmed: the response had no usable action id`);
  } catch (error) {
    const failure = mapDispatchError(error, { stepId, privilege, errorRules });
    if (failure.kind === 'rejected') return failure;
    logger.warn(`${stepId}: dispatch unconfirmed: ${failure.reason}`);
  }
  return { kind: 'unconfirmed', output: buildUnconfirmedOutput(input.endpointIds, startedAt) };
};
