/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema, isoDateTime } from '@kbn/zod/v4';
import { DurationSchema, isValidDuration, parseDuration } from '@kbn/workflows';
import { MAX_COMMENT_LENGTH } from '../../../../constants';
import {
  RESPONSE_ACTION_AGENT_TYPE,
  RESPONSE_ACTION_ALERT_IDS_MAX_SIZE,
  RESPONSE_ACTION_CASE_IDS_MAX_SIZE,
  RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE,
  RESPONSE_ACTION_ID_MAX_LENGTH,
} from '../../../../endpoint/service/response_actions/constants';
import type { ResponseActionStepKind } from './constants';
import {
  RESPONSE_ACTION_STEP_ENDPOINT_STATUSES,
  RESPONSE_ACTION_STEP_MAX_AGENT_TYPE_LENGTH,
  RESPONSE_ACTION_STEP_MAX_HOST_NAME_LENGTH,
  RESPONSE_ACTION_STEP_MAX_RESULT_ERROR_LENGTH,
  RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH,
  RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES,
  RESPONSE_ACTION_STEP_STATUSES,
  RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS,
} from './constants';

export const waitTimeoutErrorMessage = (maxMs: number): string =>
  `wait_timeout must be a duration greater than 0 and at most ${
    maxMs / 1000
  }s, for example "90s" or "1m30s"`;

/**
 * `wait_timeout` as a duration string, capped for the step kind. The cap is a `.refine()`, so it is not part
 * of the generated JSON Schema and only applies when the workflow is validated.
 */
export const buildWaitTimeoutSchema = (kind: ResponseActionStepKind) => {
  const { maxMs } = RESPONSE_ACTION_STEP_WAIT_TIMEOUT_LIMITS[kind];
  return DurationSchema.refine(
    (value) => {
      // zod keeps running checks after the regex fails, and `parseDuration` throws on an invalid string
      if (!isValidDuration(value)) {
        return true;
      }
      const ms = parseDuration(value);
      return ms > 0 && ms <= maxMs;
    },
    { message: waitTimeoutErrorMessage(maxMs) }
  );
};

const idSchema = () => z.string().min(1).max(RESPONSE_ACTION_ID_MAX_LENGTH);

/** Input ids also reject whitespace-only values, as the response action route does. */
const inputIdSchema = () =>
  idSchema().refine((value) => value.trim().length > 0, {
    message: 'IDs cannot be empty or contain only whitespace',
  });

export const buildResponseActionStepCommonInputSchema = (kind: ResponseActionStepKind) =>
  z.object({
    endpoint_ids: z
      .array(inputIdSchema())
      .min(1)
      .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE)
      .describe(
        `Elastic Defend endpoint (agent) IDs to run the action on. 1-${RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE} IDs.`
      ),
    // A bounded string, not an enum, on purpose: a value such as `sentinel_one` must reach the step
    // and fail before dispatch with `UNSUPPORTED_AGENT_TYPE_COMMAND`, not with a schema error.
    agent_type: z
      .string()
      .min(1)
      .max(RESPONSE_ACTION_STEP_MAX_AGENT_TYPE_LENGTH)
      .optional()
      .describe(
        'Agent type. Only "endpoint" (Elastic Defend) is supported; defaults to "endpoint".'
      ),
    comment: z
      .string()
      .max(MAX_COMMENT_LENGTH)
      .optional()
      .describe('Comment stored with the action in the response actions history.'),
    alert_ids: z
      .array(inputIdSchema())
      .min(1)
      .max(RESPONSE_ACTION_ALERT_IDS_MAX_SIZE)
      .optional()
      .describe(`Alert IDs to link the action to. Up to ${RESPONSE_ACTION_ALERT_IDS_MAX_SIZE}.`),
    case_ids: z
      .array(inputIdSchema())
      .min(1)
      .max(RESPONSE_ACTION_CASE_IDS_MAX_SIZE)
      .optional()
      .describe(`Case IDs to attach the action to. Up to ${RESPONSE_ACTION_CASE_IDS_MAX_SIZE}.`),
    wait_timeout: buildWaitTimeoutSchema(kind)
      .optional()
      .describe(
        'How long to wait for results, e.g. "90s". Set the workflow settings.timeout (default 6h) to cover it.'
      ),
  });

export type ResponseActionStepCommonInput = z.infer<
  ReturnType<typeof buildResponseActionStepCommonInputSchema>
>;

/** ISO-8601 timestamp, as Elasticsearch and `Date#toISOString()` produce it. */
const timestampSchema = () =>
  isoDateTime({ offset: true }).max(RESPONSE_ACTION_STEP_MAX_TIMESTAMP_LENGTH);

const responseActionStepTimestampSchema = lazySchema(timestampSchema);

/** Whether `value` is a timestamp the step output schema accepts. */
export const isResponseActionStepTimestamp = (value: string): boolean =>
  responseActionStepTimestampSchema.safeParse(value).success;

/**
 * One result per requested endpoint. Each result is step-owned: it combines `ActionDetails.agents`,
 * `agentState[id]` and `hosts[id]` per endpoint, so its keys are snake_case like the step inputs
 * (`endpoint_ids`, `agent_type`), not the camelCase of `ActionDetails`.
 */
export const responseActionStepEndpointResultSchema = lazySchema(() =>
  z.object({
    endpoint_id: idSchema(),
    agent_type: z.enum(RESPONSE_ACTION_AGENT_TYPE),
    status: z.enum(RESPONSE_ACTION_STEP_ENDPOINT_STATUSES),
    host_name: z.string().max(RESPONSE_ACTION_STEP_MAX_HOST_NAME_LENGTH).optional(),
    completed_at: timestampSchema().optional(),
    error: z.string().max(RESPONSE_ACTION_STEP_MAX_RESULT_ERROR_LENGTH).optional(),
  })
);

export const responseActionStepOutputSchema = lazySchema(() =>
  z.object({
    status: z.enum(RESPONSE_ACTION_STEP_STATUSES),
    error_code: z.enum(RESPONSE_ACTION_STEP_OUTPUT_ERROR_CODES).optional(),
    action_ids: z.array(idSchema()).max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    started_at: timestampSchema(),
    dropped_endpoint_ids: z.array(idSchema()).max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    results: z
      .array(responseActionStepEndpointResultSchema)
      .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
  })
);

export type ResponseActionStepEndpointResult = z.infer<
  typeof responseActionStepEndpointResultSchema
>;
export type ResponseActionStepOutput = z.infer<typeof responseActionStepOutputSchema>;

/** Keys of `responseActionStepEndpointResultSchema`. Step-specific result fields can never set or redefine them. */
export const RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS = [
  'endpoint_id',
  'agent_type',
  'status',
  'host_name',
  'completed_at',
  'error',
] as const satisfies ReadonlyArray<keyof ResponseActionStepEndpointResult>;

export type ResponseActionStepSharedResultKey =
  (typeof RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS)[number];

export const isResponseActionStepSharedResultKey = (
  key: string
): key is ResponseActionStepSharedResultKey =>
  (RESPONSE_ACTION_STEP_SHARED_RESULT_KEYS as readonly string[]).includes(key);
