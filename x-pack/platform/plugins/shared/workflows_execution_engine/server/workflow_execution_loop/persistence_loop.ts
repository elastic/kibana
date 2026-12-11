/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import apm from 'elastic-apm-node';
import { ExecutionStatus } from '@kbn/workflows';
import { ExecutionError } from '@kbn/workflows/server';
import type { WorkflowExecutionLoopParams } from './types';
import { WRITE_IO_TO_STREAM } from '../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import { abortableTimeout, TimeoutAbortedError } from '../utils';
import type { WorkflowExecutionCursorApi } from '../workflow_context_manager/workflow_execution_cursor';
import type { WorkflowExecutionState } from '../workflow_context_manager/workflow_execution_state';

export const FLUSH_INTERVAL_MS = 500;

const PRESERVED_IO_FAILURE_STATUSES = new Set<ExecutionStatus>([
  ExecutionStatus.CANCELLED,
  ExecutionStatus.TIMED_OUT,
  ExecutionStatus.SKIPPED,
]);

/**
 * Public diagnostic for a failed IO write. Only an HTTP status is copied.
 * Elasticsearch messages can contain rejected document values.
 */
function ioPersistCause(cause: unknown): { status?: number } {
  if (typeof cause !== 'object' || cause === null || !('statusCode' in cause)) {
    return {};
  }
  const { statusCode } = cause;
  return typeof statusCode === 'number' ? { status: statusCode } : {};
}

/** Fails the execution and records the cursor error when step payloads could not be stored. */
export function recordUnstoredIo(
  state: WorkflowExecutionState,
  cursor: WorkflowExecutionCursorApi,
  cause: unknown
): void {
  const execution = state.getWorkflowExecution();
  if (execution.error || PRESERVED_IO_FAILURE_STATUSES.has(execution.status)) {
    return;
  }
  const error = new ExecutionError({
    type: 'ExecutionIoPersistError',
    message: 'Failed to store step input or output',
    retryable: false,
    details: { cause: ioPersistCause(cause) },
  });
  state.updateWorkflowExecution({
    status: ExecutionStatus.FAILED,
    error: error.toSerializableObject(),
  });
  cursor.captureError(error);
}

/** Stores queued payloads and step metadata. Fails the run when payloads cannot be stored. */
export async function flushIoAndSteps(params: WorkflowExecutionLoopParams): Promise<void> {
  if (WRITE_IO_TO_STREAM) {
    try {
      await params.stepIoService.flush();
    } catch (error) {
      recordUnstoredIo(params.workflowExecutionState, params.workflowExecutionCursor, error);
      params.workflowExecutionCursor.stop();
    }
    await params.workflowExecutionState.flushWorkflowAndSteps();
    return;
  }

  const payloads = params.stepIoService.takePendingForStepWrite();
  try {
    await params.workflowExecutionState.flushWorkflowAndSteps(payloads);
  } catch (error) {
    if (payloads.length === 0) {
      throw error;
    }
    recordUnstoredIo(params.workflowExecutionState, params.workflowExecutionCursor, error);
    params.workflowExecutionCursor.stop();
    await params.workflowExecutionState.flushWorkflowAndSteps();
  } finally {
    params.stepIoService.settleStepWrite(payloads);
  }
}

export interface FlushStateOptions {
  workflowLogFlushSignal?: AbortSignal;
}

export async function flushState(
  params: WorkflowExecutionLoopParams,
  options: FlushStateOptions = {}
) {
  const flushSpan = apm.startSpan('persistence flush', 'workflow', 'persistence');
  // IO before step metadata so a terminal status is not readable until its
  // payloads are stored. flush() stores every document queued during the call.
  // Logs stay concurrent with the IO write.
  await Promise.all([
    flushIoAndSteps(params),
    params.eventQueue.flush({ signal: options.workflowLogFlushSignal }),
  ]);
  flushSpan?.end();
}

/**
 * Continuously persists workflow execution state and logs while the workflow is running.
 *
 * This function runs a loop that flushes the workflow execution state and queued log events
 * at regular intervals (every 0.5 seconds) until the workflow execution status is no longer RUNNING
 * OR until the persistenceAbortSignal is triggered (indicating execution has completed).
 *
 * @param params - The workflow execution loop parameters containing the workflow runtime,
 *                 execution state, and logger instances.
 * @param persistenceAbortSignal - Optional signal to abort the persistence loop immediately
 *                                  when execution completes (avoids waiting for the next flush cycle).
 * @returns A promise that resolves when the workflow execution status is no longer RUNNING
 *          or when the abort signal is triggered.
 *
 * @example
 * ```typescript
 * const abortController = new AbortController();
 * await persistenceLoop(params, abortController.signal);
 * ```
 */
export async function persistenceLoop(
  params: WorkflowExecutionLoopParams,
  persistenceAbortSignal?: AbortSignal
) {
  while (params.workflowExecutionCursor.isExecuting) {
    if (persistenceAbortSignal?.aborted) {
      return;
    }

    await flushState(params, {
      workflowLogFlushSignal: params.signal,
    });

    try {
      const waitSpan = apm.startSpan('persistence wait', 'workflow', 'wait');
      await Promise.race([
        abortableTimeout(FLUSH_INTERVAL_MS, params.signal),
        persistenceAbortSignal
          ? new Promise<void>((_, reject) => {
              if (persistenceAbortSignal.aborted) {
                reject(new TimeoutAbortedError());
                return;
              }
              persistenceAbortSignal.addEventListener(
                'abort',
                () => reject(new TimeoutAbortedError()),
                {
                  once: true,
                }
              );
            })
          : new Promise<void>(() => {}),
      ]);
      waitSpan?.end();
    } catch (error) {
      if (error instanceof TimeoutAbortedError) {
        return;
      }

      throw error;
    }
  }
}
