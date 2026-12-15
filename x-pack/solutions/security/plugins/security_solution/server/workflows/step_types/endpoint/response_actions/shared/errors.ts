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
import { buildActionNotFoundMessage } from '../../../../../endpoint/services/actions/utils/fetch_action_request_by_id';
import type { EndpointRouteErrorCode } from '../../../../../endpoint/errors';
import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../../../endpoint/errors';

export const toResponseActionExecutionError = (
  code: ResponseActionStepExecutionErrorCode,
  message: string,
  extra?: Record<string, string | number>,
  { retryable = false }: { retryable?: boolean } = {}
): ExecutionError =>
  new ExecutionError({
    type: RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES.some(
      (permissionCode) => permissionCode === code
    )
      ? 'PermissionError'
      : 'ValidationError',
    message,
    details: { code, ...extra },
    retryable,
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

/** `attributes.code` of an endpoint route error body, when the route sets one. */
const readRouteErrorCode = (body: unknown): unknown => {
  if (typeof body !== 'object' || body === null || !('attributes' in body)) return undefined;
  const { attributes } = body;
  return typeof attributes === 'object' && attributes !== null && 'code' in attributes
    ? attributes.code
    : undefined;
};

/** A step-specific mapping of one route error. */
export interface DispatchErrorRule {
  /**
   * Pre-dispatch rejections only. A 404 is excluded on purpose: without a route code it can come from after
   * the Fleet action was sent, so `mapDispatchError` must keep treating it as unconfirmed.
   */
  status: 400 | 409 | 422;
  routeCode: EndpointRouteErrorCode;
  code: ResponseActionStepExecutionErrorCode;
  message: (routeMessage: string) => string;
}

export const UNSUPPORTED_AGENT_CAPABILITY_RULE: DispatchErrorRule = {
  status: 400,
  routeCode: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY,
  code: 'UNSUPPORTED_AGENT_CAPABILITY',
  message: (routeMessage) =>
    `At least one host does not support the requested options (${routeMessage}). No action was created.`,
};

export type DispatchFailure =
  | { kind: 'rejected'; error: ExecutionError }
  | { kind: 'unconfirmed'; reason: string };

export const mapDispatchError = (
  error: unknown,
  {
    stepId,
    privilege,
    errorRules = [],
  }: {
    stepId: string;
    privilege: string;
    errorRules?: readonly DispatchErrorRule[];
  }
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
    // The route rejects the whole request when any id belongs to another space.
    if (
      status === 404 &&
      readRouteErrorCode(body) === ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE
    ) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(
          'AGENTS_NOT_IN_SPACE',
          `At least one of the endpoint_ids is not an Elastic Defend host in this space (${routeMessage}). No action was created.`
        ),
      };
    }
    const rule = errorRules.find(
      ({ status: ruleStatus, routeCode }) =>
        status === ruleStatus && readRouteErrorCode(body) === routeCode
    );
    if (rule) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(rule.code, rule.message(routeMessage), { status }),
      };
    }
    // Before dispatch, the route reports a host outside the space with the code above, so a 404 without a
    // code comes from after the Fleet action was sent: the read-back of the action, or the agent re-check
    // when the request doc is written. Either way the action may exist.
    // A 400 or 403 can come from either side of dispatch (the same re-check can throw them), so they stay
    // `REQUEST_REJECTED` for now. Tracked in elastic/security-team#20203.
    if (status === 404) {
      const failedStep =
        typeof bodyMessage === 'string' && isActionReadBackNotFound(bodyMessage)
          ? 'action read-back failed'
          : 'request failed after dispatch';
      return { kind: 'unconfirmed', reason: `${failedStep}: ${routeMessage}` };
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
          'REQUEST_REJECTED',
          `${stepId} request was rejected (HTTP ${status}): ${routeMessage}. No action was created.`,
          { status },
          // Rate limiting rejects before anything is sent, so trying again cannot create a second action.
          { retryable: status === 429 }
        ),
      };
    }
  }
  return {
    kind: 'unconfirmed',
    reason: error instanceof Error ? error.message : 'Unknown dispatch error',
  };
};
