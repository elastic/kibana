/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';

/**
 * Turns a not yet persisted execution into the record of a run an execution guard refused:
 * `SKIPPED` with the reason, shaped like a run dropped by its concurrency policy.
 * An execution already built as `FAILED` is left alone so its error is not hidden.
 */
export const markExecutionSkippedByGuard = <T extends Partial<EsWorkflowExecution>>(
  execution: T,
  reason: string
): T => {
  if (execution.status === ExecutionStatus.FAILED) {
    return execution;
  }
  const now = new Date().toISOString();
  Object.assign(execution, {
    status: ExecutionStatus.SKIPPED,
    cancelRequested: true,
    cancellationReason: reason,
    cancelledAt: now,
    cancelledBy: 'system',
    finishedAt: now,
  });
  return execution;
};
