/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { EndpointAuthz } from '../../../../../../common/endpoint/types/authz';
import type { ResponseActionStepExecutionErrorCode } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import { HOST_NOT_ENROLLED } from '../../../../../endpoint/services/actions/clients/lib/base_response_actions_client';
import { buildActionNotFoundMessage } from '../../../../../endpoint/services/actions/utils/fetch_action_request_by_id';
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

export type DispatchFailure =
  | { kind: 'rejected'; error: ExecutionError }
  | { kind: 'unconfirmed'; reason: string };

export type DispatchErrorRuleCode =
  | 'INVALID_INPUT'
  | 'UNSUPPORTED_AGENT_TYPE_COMMAND'
  | 'AGENTS_NOT_IN_SPACE';

export interface DispatchErrorRule {
  status: number;
  match: { bodyCode: string } | { routeMessage: string };
  code: DispatchErrorRuleCode;
  message: string;
}

export const DEFAULT_DISPATCH_ERROR_RULES: readonly DispatchErrorRule[] = [
  {
    status: 400,
    match: { routeMessage: HOST_NOT_ENROLLED },
    code: 'AGENTS_NOT_IN_SPACE',
    message:
      'None of the endpoint_ids is an Elastic Defend host in this space. No action was created.',
  },
];

const getInvalidDispatchErrorRuleReason = ({
  status,
  match,
  message,
}: DispatchErrorRule): string | undefined => {
  if (!Number.isInteger(status) || status < 400 || status > 499) {
    return `status ${status} is not a 4xx status`;
  }
  if ([401, 403, 408].includes(status)) {
    return `status ${status} is handled by the fixed dispatch table`;
  }
  if (('bodyCode' in match ? match.bodyCode : match.routeMessage).length === 0) {
    return 'match value is empty';
  }
  if (!message.endsWith('No action was created.')) {
    return 'message must end with "No action was created."';
  }
  return undefined;
};

export const assertValidDispatchErrorRules = (
  rules: readonly DispatchErrorRule[],
  stepId: string
): void => {
  rules.forEach((rule, index) => {
    const reason = getInvalidDispatchErrorRuleReason(rule);
    if (reason) {
      throw new Error(`${stepId}: invalid dispatch error rule ${index}: ${reason}`);
    }
  });
};

export const mapDispatchError = (
  error: unknown,
  {
    stepId,
    privilege,
    rules = [],
  }: {
    stepId: string;
    privilege: keyof EndpointAuthz;
    rules?: readonly DispatchErrorRule[];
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

    const attributes =
      typeof body === 'object' && body !== null && 'attributes' in body
        ? body.attributes
        : undefined;
    const bodyCode =
      typeof attributes === 'object' && attributes !== null && 'code' in attributes
        ? attributes.code
        : undefined;
    const rule = [...rules, ...DEFAULT_DISPATCH_ERROR_RULES].find(
      ({ status: ruleStatus, match }) =>
        status === ruleStatus &&
        ('bodyCode' in match
          ? typeof bodyCode === 'string' && bodyCode === match.bodyCode
          : typeof bodyMessage === 'string' && bodyMessage === match.routeMessage)
    );
    if (rule) {
      return {
        kind: 'rejected',
        error: toResponseActionExecutionError(rule.code, rule.message),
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
