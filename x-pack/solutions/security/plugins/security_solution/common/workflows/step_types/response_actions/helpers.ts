/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidDuration, parseDuration } from '@kbn/workflows';

import type { endpoint_types_actions_ActionDetails as ActionDetails } from '@kbn/security-solution-endpoint-common';
import type {
  ResponseActionStepEndpointStatus,
  ResponseActionStepStatus,
  ResponseActionStepWaitTimeoutLimits,
} from './constants';
import {
  RESPONSE_ACTION_STEP_MAX_HOST_NAME_LENGTH,
  RESPONSE_ACTION_STEP_MAX_RESULT_ERROR_LENGTH,
} from './constants';
import type { ResponseActionStepEndpointResult } from './schemas';
import { isResponseActionStepTimestamp, waitTimeoutErrorMessage } from './schemas';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_WITHOUT_ZONE = /^\d{4}-\d{2}-\d{2}T[\d:.]+$/;
const DATE_TIME_COMPACT_OFFSET = /^(\d{4}-\d{2}-\d{2}T[\d:.]+)([+-]\d{2})(\d{2})$/;

/**
 * The stored response timestamp in a form the output schema accepts, or `undefined` when there is none.
 * A schema-valid value is kept verbatim, so its precision and offset are not changed. A value without a
 * zone is read as UTC, as Elasticsearch does: `2026-11-30` becomes `2026-11-30T00:00:00Z` and
 * `2026-11-30T10:00:00` becomes `2026-11-30T10:00:00Z`. A compact offset such as `+0100` becomes `+01:00`.
 * Anything else is left out.
 */
const toIsoTimestamp = (value: string | undefined): string | undefined => {
  if (!value) {
    return undefined;
  }
  if (isResponseActionStepTimestamp(value)) {
    return value;
  }
  let candidate: string | undefined;
  if (DATE_ONLY.test(value)) {
    candidate = `${value}T00:00:00Z`;
  } else if (DATE_TIME_WITHOUT_ZONE.test(value)) {
    candidate = `${value}Z`;
  } else if (DATE_TIME_COMPACT_OFFSET.test(value)) {
    candidate = value.replace(DATE_TIME_COMPACT_OFFSET, '$1$2:$3');
  }
  return candidate && isResponseActionStepTimestamp(candidate) ? candidate : undefined;
};

/**
 * Builds one result per requested endpoint id, in the same order (duplicates kept). Ids the action
 * wasn't created for are `dropped`. Keys without a value are left out.
 */
export const toEndpointResults = (
  actionDetails: Pick<ActionDetails, 'agents' | 'agentState' | 'hosts' | 'agentType'>,
  endpointIds: readonly string[]
): ResponseActionStepEndpointResult[] => {
  const actionAgents = new Set(actionDetails.agents);

  return endpointIds.map((id): ResponseActionStepEndpointResult => {
    const base = { endpoint_id: id, agent_type: actionDetails.agentType };

    if (!actionAgents.has(id)) {
      return { ...base, status: 'dropped' };
    }

    const hostName = actionDetails.hosts?.[id]?.name;
    const hostFields =
      typeof hostName === 'string' && hostName.length > 0
        ? { host_name: hostName.slice(0, RESPONSE_ACTION_STEP_MAX_HOST_NAME_LENGTH) }
        : {};
    const agentState = actionDetails.agentState?.[id];

    if (!agentState || !agentState.isCompleted) {
      return { ...base, status: 'pending', ...hostFields };
    }

    const completedAt = toIsoTimestamp(agentState.completedAt);
    const completedFields = completedAt ? { completed_at: completedAt } : {};

    if (agentState.wasCanceled) {
      return { ...base, status: 'canceled', ...hostFields, ...completedFields };
    }

    if (agentState.wasSuccessful) {
      return { ...base, status: 'success', ...hostFields, ...completedFields };
    }

    const error = (agentState.errors ?? [])
      .join('; ')
      .slice(0, RESPONSE_ACTION_STEP_MAX_RESULT_ERROR_LENGTH);

    return {
      ...base,
      status: 'failed',
      ...hostFields,
      ...completedFields,
      ...(error.length > 0 ? { error } : {}),
    };
  });
};

/**
 * Applies the step status table in order. `undefined` means "keep polling". Empty results are `failed`.
 *
 * `partial` means at least one host succeeded and at least one did not. A host that did not succeed may
 * have failed, been canceled, been dropped, or still been `pending` when the deadline passed: `partial`
 * carries no `error_code`, so a workflow that must tell a timeout apart reads `results[*].status`.
 * `timed_out` is used only when no host succeeded and at least one was still pending.
 *
 * This differs on purpose from the osquery steps, where `[failed, pending]` at the deadline is `failed`. A
 * pending response action keeps running on the host after the step stops waiting (a host can still be
 * isolated later), so reporting the step as `failed` would be wrong. An osquery query that has not
 * answered by the deadline has no lasting effect.
 */
export const deriveStepStatus = (
  results: ReadonlyArray<{ status: ResponseActionStepEndpointStatus }>,
  deadlinePassed: boolean
): ResponseActionStepStatus | undefined => {
  const hasPending = results.some((result) => result.status === 'pending');

  if (hasPending && !deadlinePassed) {
    return undefined;
  }
  if (results.length > 0 && results.every((result) => result.status === 'success')) {
    return 'success';
  }
  if (results.some((result) => result.status === 'success')) {
    return 'partial';
  }
  if (hasPending) {
    return 'timed_out';
  }
  return 'failed';
};

/** Thrown for an unusable `wait_timeout`; the step factory maps it to an `INVALID_INPUT` ValidationError. */
export class InvalidWaitTimeoutError extends Error {
  public readonly name = 'InvalidWaitTimeoutError';
  public readonly code = 'INVALID_INPUT' as const;
}

/**
 * Runtime check behind the schema refine, since a rendered template can get past the schema.
 * Throws instead of clamping so the step fails before anything is dispatched.
 */
export const parseWaitTimeoutMs = (
  value: string | undefined,
  { defaultMs, maxMs }: ResponseActionStepWaitTimeoutLimits
): number => {
  if (value === undefined) {
    return defaultMs;
  }
  if (!isValidDuration(value)) {
    throw new InvalidWaitTimeoutError(waitTimeoutErrorMessage(maxMs));
  }
  const ms = parseDuration(value);
  if (ms <= 0 || ms > maxMs) {
    throw new InvalidWaitTimeoutError(waitTimeoutErrorMessage(maxMs));
  }
  return ms;
};
