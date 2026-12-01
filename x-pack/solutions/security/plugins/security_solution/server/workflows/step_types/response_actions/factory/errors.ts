/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { EndpointAuthz } from '../../../../../common/endpoint/types/authz';
import type { ResponseActionStepExecutionErrorCode } from '../../../../../common/workflows/step_types/response_actions/constants';
import { RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES } from '../../../../../common/workflows/step_types/response_actions/constants';
import { HOST_NOT_ENROLLED } from '../../../../endpoint/services/actions/clients/lib/base_response_actions_client';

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

/** `getActionDetailsById`'s NotFoundError message, returned when the route cannot read back the action it created. */
const ACTION_READ_BACK_NOT_FOUND = /^Action with id '.+' not found\.$/;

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
    // The route reads the action back after creating it; a 404 from that read means the action may exist.
    if (status === 404 && typeof bodyMessage === 'string' && ACTION_READ_BACK_NOT_FOUND.test(bodyMessage)) {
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
