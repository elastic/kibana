/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { getUnsupportedRunAsError } from './unsupported_run_as_mode';
import { getExecutionServiceAccountId, isPermanentMintFailure } from '../service_account_execution';

const identityTaskErrors = new WeakSet<Error>();

/** Classify a failure before the run or resume worker entered the execution. */
export const getWorkflowIdentityFailure = (
  execution: EsWorkflowExecution,
  error: unknown
): { type: string; message: string } | undefined => {
  const unsupported = getUnsupportedRunAsError(
    execution.workflowDefinition?.settings,
    execution.effectiveIdentity
  );
  if (unsupported) return unsupported;
  if (!getExecutionServiceAccountId(execution)) return;
  return {
    type: 'ServiceAccountExecutionError',
    message: error instanceof Error ? error.message : String(error),
  };
};

/** Reports a finalized, permanent identity failure to Task Manager as a user error. */
export const toWorkflowIdentityTaskError = (error: unknown): unknown => {
  if (!(error instanceof Error) || !isPermanentMintFailure(error)) {
    return error;
  }
  identityTaskErrors.add(error);
  return createTaskRunError(error, TaskErrorSource.USER);
};

/** Whether `error` was reported to Task Manager by `toWorkflowIdentityTaskError`. */
export const isWorkflowIdentityTaskError = (error: unknown): boolean =>
  error instanceof Error && identityTaskErrors.has(error);
