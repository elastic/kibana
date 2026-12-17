/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Shared contract of the Elastic Defend response action workflow steps.
 * Codes can only be added to after the steps ship as `tech_preview`; never rename one.
 */

/** `confirm` steps wait for the action to finish on the host; `retrieve` steps also fetch its output. */
export const RESPONSE_ACTION_STEP_KINDS = ['confirm', 'retrieve'] as const;
export type ResponseActionStepKind = (typeof RESPONSE_ACTION_STEP_KINDS)[number];

export interface ResponseActionStepWaitTimeoutLimits {
  defaultMs: number;
  maxMs: number;
}

export const RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS: Readonly<
  Record<ResponseActionStepKind, Readonly<ResponseActionStepWaitTimeoutLimits>>
> = {
  confirm: { defaultMs: 15 * 60_000, maxMs: 60 * 60_000 },
  retrieve: { defaultMs: 30 * 60_000, maxMs: 24 * 60 * 60_000 },
};

export const RESPONSE_ACTION_STEP_STATUSES = ['success', 'partial', 'failed', 'timed_out'] as const;
export type ResponseActionStepStatus = (typeof RESPONSE_ACTION_STEP_STATUSES)[number];

export const RESPONSE_ACTION_STEP_ENDPOINT_STATUSES = [
  'success',
  'failed',
  'canceled',
  'pending',
  'dropped',
] as const;
export type ResponseActionStepEndpointStatus =
  (typeof RESPONSE_ACTION_STEP_ENDPOINT_STATUSES)[number];

/** `error_code` values in the step output. */
export const RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES = [
  'DISPATCH_UNCONFIRMED',
  'ACTION_NOT_VISIBLE',
  'STATUS_UNREADABLE_FORBIDDEN',
  'RESULT_TOO_LARGE',
] as const;
export type ResponseActionStepOutputErrorCode =
  (typeof RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES)[number];

/**
 * `details.code` values on the pre-dispatch `ExecutionError`. `INVALID_INPUT` is for step input the step
 * rejects itself; `REQUEST_REJECTED` is for any other 4xx the response action route returns, except a 404
 * without a route code, which can come from after dispatch and so is reported as `DISPATCH_UNCONFIRMED`.
 * `UNSUPPORTED_AGENT_CAPABILITY` is a route rejection because a target host's Endpoint lacks a
 * capability required by the requested options.
 */
export const RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES = [
  'INVALID_INPUT',
  'REQUEST_REJECTED',
  'UNSUPPORTED_AGENT_TYPE_COMMAND',
  'AGENTS_NOT_IN_SPACE',
  'MISSING_PRIVILEGE',
  'UNSUPPORTED_AGENT_CAPABILITY',
] as const;
export type ResponseActionStepExecutionErrorCode =
  (typeof RESPONSE_ACTION_STEP_EXECUTION_ERROR_CODES)[number];

/** Execution error codes raised as `PermissionError`; every other execution code is a `ValidationError`. */
export const RESPONSE_ACTION_STEP_PERMISSION_ERROR_CODES = [
  'MISSING_PRIVILEGE',
] as const satisfies readonly ResponseActionStepExecutionErrorCode[];

export const RESPONSE_ACTION_STEP_SUPPORTED_AGENT_TYPES = ['endpoint'] as const;
export const RESPONSE_ACTION_STEP_DEFAULT_AGENT_TYPE =
  RESPONSE_ACTION_STEP_SUPPORTED_AGENT_TYPES[0];

export const RESPONSE_ACTION_STEP_MAX_AGENT_TYPE_LENGTH = 64;
export const RESPONSE_ACTION_STEP_MAX_HOST_NAME_LENGTH = 256;
export const RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH = 64;
export const RESPONSE_ACTION_STEP_MAX_RESULT_ERROR_LENGTH = 10_000;
/** Shorter cap for the per-host error kept in step state, so 250 hosts stay small between polls. */
export const RESPONSE_ACTION_STEP_MAX_STATE_ERROR_LENGTH = 1_000;
