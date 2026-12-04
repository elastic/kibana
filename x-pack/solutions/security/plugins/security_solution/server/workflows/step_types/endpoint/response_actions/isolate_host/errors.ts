/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { ResponseActionStepExecutionErrorCode } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { HOST_NOT_ENROLLED } from '../../../../../endpoint/services/actions/clients/lib/base_response_actions_client';
import { buildActionNotFoundMessage } from '../../../../../endpoint/services/actions/action_details_by_id';

export const toResponseActionExecutionError = (
  code: ResponseActionStepExecutionErrorCode,
  message: string,
  extra?: Record<string, string | number>
): ExecutionError =>
  new ExecutionError({
    type: RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES.some(
      (permissionCode) => permissionCode === code
    )
      ? 'PermissionError'
      : 'ValidationError',
    message,
    details: { code, ...extra },
    retryable: false,
  });

/**
 * Matches `getActionDetailsById`'s NotFoundError message for any action id, returned when the route cannot
 * read back the action it created. Built from the source message so a rewording cannot silently turn this
 * 404 into "No action was created".
 */
const ACTION_ID_PLACEHOLDER = '\u0000';
const [READ_BACK_PREFIX, READ_BACK_SUFFIX] =
  buildActionNotFoundMessage(ACTION_ID_PLACEHOLDER).split(ACTION_ID_PLACEHOLDER);
const isActionReadBackNotFound = (message: string): boolean =>
  message.length > READ_BACK_PREFIX.length + READ_BACK_SUFFIX.length &&
  message.startsWith(READ_BACK_PREFIX) &&
  message.endsWith(READ_BACK_SUFFIX);

/**
 * Fleet's `getAgentById` throws `AgentNotFoundError` with this message (route status 404) when the agent does not
 * exist or belongs to another space. Matched only for a requested id, so other 404s stay `INVALID_INPUT`.
 */
const buildFleetAgentNotFoundMessage = (agentId: string) => `Agent ${agentId} not found`;
const findAgentNotFoundInSpace = (message: string, endpointIds: readonly string[]) =>
  endpointIds.find((endpointId) => message === buildFleetAgentNotFoundMessage(endpointId));

export type DispatchFailure =
  | { kind: 'rejected'; error: ExecutionError }
  | { kind: 'unconfirmed'; reason: string };

export const mapDispatchError = (
  error: unknown,
  {
    stepId,
    privilege,
    endpointIds,
  }: { stepId: string; privilege: string; endpointIds: readonly string[] }
): DispatchFailure => {
  if (error instanceof KibanaApiCallError) {
    const { status, body } = error;
    const bodyMessage =
      typeof body === 'object' && body !== null && 'message' in body ? body.message : undefined;
    const routeMessage = (typeof bodyMessage === 'string' ? bodyMessage : error.message).slice(
      0,
      1000
    );

    if (status === 400 && bodyMessage === HOST_NOT_ENROLLED) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(
          'AGENTS_NOT_IN_SPACE',
          'None of the endpoint_ids is an Elastic Defend host in this space. No action was created.'
        ),
      };
    }
    const agentNotInSpace =
      status === 404 && typeof bodyMessage === 'string'
        ? findAgentNotFoundInSpace(bodyMessage, endpointIds)
        : undefined;
    if (agentNotInSpace !== undefined) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(
          'AGENTS_NOT_IN_SPACE',
          `Endpoint ${agentNotInSpace} is not an Elastic Defend host in this space. No action was created.`
        ),
      };
    }
    // The route reads the action back after creating it; a 404 from that read means the action may exist.
    if (
      status === 404 &&
      typeof bodyMessage === 'string' &&
      isActionReadBackNotFound(bodyMessage)
    ) {
      return { kind: 'unconfirmed', reason: `action read-back failed: ${routeMessage}` };
    }
    if (status === 401 || status === 403) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(
          'MISSING_PRIVILEGE',
          `${stepId} request was refused (HTTP ${status}): ${routeMessage}. No action was created.`,
          { privilege, status }
        ),
      };
    }
    if (status >= 400 && status < 500 && status !== 408) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(
          'INVALID_INPUT',
          `${stepId} request was rejected (HTTP ${status}): ${routeMessage}. No action was created.`,
          { status }
        ),
      };
    }
  }
  return {
    kind: 'unconfirmed',
    reason: error instanceof Error ? error.message : 'Unknown dispatch error',
  };
};
