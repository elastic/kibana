/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { ExecutionError } from '@kbn/workflows/server';
import type { ResponseActionStepKind } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import {
  RESPONSE_ACTION_STEP_DEFAULT_AGENT_TYPE,
  RESPONSE_ACTION_STEP_SUPPORTED_AGENT_TYPES,
  RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import {
  InvalidWaitTimeoutError,
  parseWaitTimeoutMs,
} from '../../../../../../common/workflows/step_types/endpoint/response_actions/helpers';
import type { ResponseActionStepCommonInput } from '../../../../../../common/workflows/step_types/endpoint/response_actions/schemas';
import { toResponseActionExecutionError } from './errors';

/** Request parameters mapped from validated step input. */
export type ResponseActionRequestParameters = Readonly<Record<string, string | number | boolean>>;

export interface ValidatedResponseActionInput {
  endpointIds: string[];
  waitMs: number;
  body: {
    endpoint_ids: string[];
    agent_type: 'endpoint';
    comment?: string;
    alert_ids?: string[];
    case_ids?: string[];
    parameters?: ResponseActionRequestParameters;
  };
}

export const validateResponseActionInput = <TInput extends ResponseActionStepCommonInput>(
  input: unknown,
  {
    inputSchema,
    kind,
    stepId,
    toParameters,
  }: {
    inputSchema: z.ZodType<TInput>;
    kind: ResponseActionStepKind;
    stepId: string;
    toParameters?: (input: TInput) => ResponseActionRequestParameters;
  }
): ValidatedResponseActionInput | ExecutionError => {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map(({ path, message }) => (path.length > 0 ? `${path.join('.')}: ${message}` : message))
      .join('; ');
    return toResponseActionExecutionError(
      'INVALID_INPUT',
      `Invalid input: ${issues}`.slice(0, 1000)
    );
  }

  const {
    endpoint_ids: endpointIds,
    agent_type: agentType,
    wait_timeout: waitTimeout,
    comment,
    alert_ids: alertIds,
    case_ids: caseIds,
  } = parsed.data;
  if (
    agentType !== undefined &&
    !RESPONSE_ACTION_STEP_SUPPORTED_AGENT_TYPES.some((supported) => supported === agentType)
  ) {
    return toResponseActionExecutionError(
      'UNSUPPORTED_AGENT_TYPE_COMMAND',
      `Agent type "${agentType}" is not supported by ${stepId}. Supported: ${RESPONSE_ACTION_STEP_SUPPORTED_AGENT_TYPES.join(', ')}.`
    );
  }

  let waitMs: number;
  try {
    waitMs = parseWaitTimeoutMs(waitTimeout, RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS[kind]);
  } catch (error) {
    if (error instanceof InvalidWaitTimeoutError) {
      return toResponseActionExecutionError('INVALID_INPUT', error.message);
    }
    throw error;
  }

  return {
    endpointIds,
    waitMs,
    body: {
      endpoint_ids: endpointIds,
      agent_type: RESPONSE_ACTION_STEP_DEFAULT_AGENT_TYPE,
      ...(comment !== undefined ? { comment } : {}),
      ...(alertIds !== undefined ? { alert_ids: alertIds } : {}),
      ...(caseIds !== undefined ? { case_ids: caseIds } : {}),
      ...(toParameters ? { parameters: toParameters(parsed.data) } : {}),
    },
  };
};
