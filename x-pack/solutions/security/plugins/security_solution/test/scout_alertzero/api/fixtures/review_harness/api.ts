/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SYSTEM_SECURITY_WORKER_IDS } from '@kbn/alertzero-common';
import type { ApiClientFixture } from '@kbn/scout-security';
import type { JsonObject } from '@kbn/utility-types';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { findStepOutput } from '../workflow_runs';

export const INTERNAL_V1_HEADERS = {
  'kbn-xsrf': 'true',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};

export const expectStatus = <TBody>(
  what: string,
  { statusCode, body }: { statusCode: number; body: TBody },
  accepted: number[] = [200]
): void => {
  if (!accepted.includes(statusCode)) {
    throw new Error(`${what}: status ${statusCode} ${JSON.stringify(body)}`);
  }
};

/** True for statuses a poll waits out: a route or object that is not there yet, or a server error. */
export const isTransientStatus = (statusCode: number): boolean =>
  statusCode === 404 || statusCode >= 500;

export const findStepOutputObject = (
  execution: WorkflowExecutionDto,
  stepId: string
): JsonObject | undefined => {
  const output = findStepOutput(execution, stepId);
  return typeof output === 'object' && output !== null && !Array.isArray(output)
    ? output
    : undefined;
};

/** Runs before each poll of a wait, and throws to fail the wait early. */
export type PollHook = () => void | Promise<void>;

export type WorkerId = (typeof SYSTEM_SECURITY_WORKER_IDS)[number];

/** A space, and the user the calls in it are made as. */
export interface SpaceArgs {
  apiClient: ApiClientFixture;
  headers: Record<string, string>;
  spaceId: string;
}
