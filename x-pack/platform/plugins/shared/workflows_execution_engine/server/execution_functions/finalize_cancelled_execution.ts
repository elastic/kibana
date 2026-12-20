/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus, WORKFLOW_EXECUTE_STEP_TYPE } from '@kbn/workflows';
import { WorkflowExecutionNotFoundError } from '@kbn/workflows/common/errors';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';

const MAX_VERSION_CONFLICT_RETRIES = 3;

async function closeNonTerminalStepsOnCancel({
  execution,
  stepExecutionRepository,
  cancelChildExecution,
  cancellationReason,
  finishedAt,
  signal,
}: {
  execution: EsWorkflowExecution;
  stepExecutionRepository: StepExecutionRepository;
  cancelChildExecution?: (childExecutionId: string) => Promise<void>;
  cancellationReason: string;
  finishedAt: string;
  signal?: AbortSignal;
}): Promise<void> {
  const nonTerminalSteps =
    await stepExecutionRepository.getNonTerminalStepExecutionsByWorkflowExecution(
      execution.id,
      execution.stepExecutionIds,
      { signal }
    );

  // Durably cancel any synchronous child workflow referenced by a non-terminal
  // `workflow.execute` step before closing steps or publishing parent CANCELLED.
  if (cancelChildExecution) {
    for (const step of nonTerminalSteps) {
      signal?.throwIfAborted();
      const childExecutionId =
        step.stepType === WORKFLOW_EXECUTE_STEP_TYPE &&
        typeof step.state?.executionId === 'string' &&
        step.state.executionId.length > 0
          ? step.state.executionId
          : undefined;
      if (childExecutionId) {
        try {
          await cancelChildExecution(childExecutionId);
        } catch (error) {
          if (!(error instanceof WorkflowExecutionNotFoundError)) {
            throw error;
          }
        }
      }
    }
  }

  if (nonTerminalSteps.length === 0) {
    return;
  }

  signal?.throwIfAborted();
  await stepExecutionRepository.bulkUpsert(
    nonTerminalSteps.map((step) => ({
      id: step.id,
      status: ExecutionStatus.CANCELLED,
      error: {
        type: 'WorkflowCancelled',
        message: cancellationReason,
      },
      finishedAt,
    }))
  );
}

/**
 * Directly transitions a non-terminal execution to `CANCELLED` using optimistic
 * concurrency control and publishes its finished event once when no execution
 * loop will observe `cancelRequested` (`PENDING`/`QUEUED` in `cancelWorkflow`,
 * or an orphaned run whose checkpoint cannot enter `workflowRuntime.resume()`).
 *
 * Returns `false` without writing or publishing if the execution no longer exists,
 * already reached a terminal status, or moved out of `onlyIfStatuses`.
 */
export async function finalizeCancelledExecution({
  execution,
  workflowExecutionRepository,
  stepExecutionRepository,
  cancelChildExecution,
  cancelMetadata,
  onlyIfStatuses,
  signal,
}: {
  execution: EsWorkflowExecution;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository?: StepExecutionRepository;
  cancelChildExecution?: (childExecutionId: string) => Promise<void>;
  cancelMetadata?: {
    cancellationReason: string;
    cancelledAt: string;
    cancelledBy: string;
  };
  onlyIfStatuses?: readonly ExecutionStatus[];
  signal?: AbortSignal;
}): Promise<boolean> {
  for (let attempt = 0; attempt <= MAX_VERSION_CONFLICT_RETRIES; attempt++) {
    signal?.throwIfAborted();
    const current = await workflowExecutionRepository.getWorkflowExecutionWithVersion(
      execution.id,
      execution.spaceId
    );
    if (!current || isTerminalStatus(current.execution.status)) {
      return false;
    }
    if (onlyIfStatuses && !onlyIfStatuses.includes(current.execution.status)) {
      return false;
    }
    if (attempt === MAX_VERSION_CONFLICT_RETRIES) {
      break;
    }

    const finishedAt = new Date().toISOString();
    const cancellationReason =
      cancelMetadata?.cancellationReason ??
      current.execution.cancellationReason ??
      'Workflow cancelled.';

    if (stepExecutionRepository) {
      await closeNonTerminalStepsOnCancel({
        execution: current.execution,
        stepExecutionRepository,
        cancelChildExecution,
        cancellationReason,
        finishedAt,
        signal,
      });
    }

    const startedAtMs = current.execution.startedAt ? Date.parse(current.execution.startedAt) : NaN;
    const duration = Number.isFinite(startedAtMs)
      ? Math.max(0, Date.parse(finishedAt) - startedAtMs)
      : undefined;

    const terminalFields: Partial<EsWorkflowExecution> = {
      status: ExecutionStatus.CANCELLED,
      finishedAt,
      ...(duration !== undefined ? { duration } : {}),
      ...(cancelMetadata
        ? {
            cancelRequested: true,
            cancellationReason: cancelMetadata.cancellationReason,
            cancelledAt: cancelMetadata.cancelledAt,
            cancelledBy: cancelMetadata.cancelledBy,
          }
        : {}),
    };

    const updated = await workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion(
      {
        id: execution.id,
        ...terminalFields,
      },
      { seqNo: current.seqNo, primaryTerm: current.primaryTerm }
    );
    if (updated) {
      await publishFinishedWorkflowExecution(current.execution, terminalFields);
      return true;
    }
  }

  throw new Error(
    `Workflow execution ${execution.id} kept changing during cancellation finalization.`
  );
}
