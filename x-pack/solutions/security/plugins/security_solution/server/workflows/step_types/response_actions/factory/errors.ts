/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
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

export const assertValidDispatchErrorRules = (
  rules: readonly DispatchErrorRule[],
  stepId: string
): void => {
  for (const { status, message } of rules) {
    if (
      !Number.isInteger(status) ||
      status < 400 ||
      status > 499 ||
      [401, 403, 408].includes(status) ||
      !message.endsWith('No action was created.')
    ) {
      throw new Error(`${stepId}: invalid dispatch error rule`);
    }
  }
};

export const mapDispatchError = (
  error: unknown,
  {
    stepId,
    privilege,
    rules = [],
  }: {
    stepId: string;
    privilege: string;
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
