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

interface CancelMetadata {
  cancellationReason: string;
  cancelledAt: string;
  cancelledBy: string;
}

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

function buildTerminalCancelFields(
  currentExecution: EsWorkflowExecution,
  needsStepCleanup: boolean,
  cancelMetadata?: CancelMetadata
): Partial<EsWorkflowExecution> {
  const finishedAt = new Date().toISOString();
  const startedAtMs = currentExecution.startedAt ? Date.parse(currentExecution.startedAt) : NaN;
  const duration = Number.isFinite(startedAtMs)
    ? Math.max(0, Date.parse(finishedAt) - startedAtMs)
    : undefined;

  return {
    status: ExecutionStatus.CANCELLED,
    finishedAt,
    ...(duration !== undefined ? { duration } : {}),
    ...(needsStepCleanup
      ? {
          context: {
            ...currentExecution.context,
            cancellationCleanupPending: true,
          },
        }
      : {}),
    ...(cancelMetadata
      ? {
          cancelRequested: true,
          cancellationReason: cancelMetadata.cancellationReason,
          cancelledAt: cancelMetadata.cancelledAt,
          cancelledBy: cancelMetadata.cancelledBy,
        }
      : {}),
  };
}

async function claimCancellationOwnership({
  execution,
  workflowExecutionRepository,
  needsStepCleanup,
  cancelMetadata,
  onlyIfStatuses,
  signal,
}: {
  execution: EsWorkflowExecution;
  workflowExecutionRepository: WorkflowExecutionRepository;
  needsStepCleanup: boolean;
  cancelMetadata?: CancelMetadata;
  onlyIfStatuses?: readonly ExecutionStatus[];
  signal?: AbortSignal;
}): Promise<EsWorkflowExecution | null> {
  for (let attempt = 0; attempt <= MAX_VERSION_CONFLICT_RETRIES; attempt++) {
    signal?.throwIfAborted();
    const current = await workflowExecutionRepository.getWorkflowExecutionWithVersion(
      execution.id,
      execution.spaceId
    );
    if (!current) {
      return null;
    }
    if (
      needsStepCleanup &&
      current.execution.status === ExecutionStatus.CANCELLED &&
      current.execution.context?.cancellationCleanupPending === true
    ) {
      return current.execution;
    }
    if (isTerminalStatus(current.execution.status)) {
      return null;
    }
    if (onlyIfStatuses && !onlyIfStatuses.includes(current.execution.status)) {
      return null;
    }
    if (attempt === MAX_VERSION_CONFLICT_RETRIES) {
      break;
    }

    const terminalFields = buildTerminalCancelFields(
      current.execution,
      needsStepCleanup,
      cancelMetadata
    );

    // Re-check immediately before writing the terminal status so an abort that
    // arrived during the read never commits a parent transition.
    signal?.throwIfAborted();
    const updated = await workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion(
      {
        id: execution.id,
        ...terminalFields,
      },
      { seqNo: current.seqNo, primaryTerm: current.primaryTerm }
    );
    if (updated) {
      return {
        ...current.execution,
        ...terminalFields,
      };
    }
  }

  throw new Error(
    `Workflow execution ${execution.id} kept changing during cancellation finalization.`
  );
}

/**
 * Directly transitions a non-terminal execution to `CANCELLED` using optimistic
 * concurrency control before closing steps or cancelling synchronous children,
 * then publishes its finished event once (`PENDING`/`QUEUED` in `cancelWorkflow`,
 * or an orphaned run whose checkpoint cannot enter `workflowRuntime.resume()`).
 *
 * When step/child cleanup is required, sets `context.cancellationCleanupPending`
 * on the winning parent update so any interrupted cleanup can safely resume on
 * retry without leaving a concurrently `COMPLETED` parent with `CANCELLED` steps.
 *
 * Returns `false` without writing or publishing if the execution no longer exists,
 * already reached a terminal status (with no pending cleanup), or moved out of
 * `onlyIfStatuses`.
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
  cancelMetadata?: CancelMetadata;
  onlyIfStatuses?: readonly ExecutionStatus[];
  signal?: AbortSignal;
}): Promise<boolean> {
  // Phase 1: Win ownership of the parent execution document via optimistic
  // concurrency before mutating steps or cancelling child executions.
  const ownedExecution = await claimCancellationOwnership({
    execution,
    workflowExecutionRepository,
    needsStepCleanup: Boolean(stepExecutionRepository),
    cancelMetadata,
    onlyIfStatuses,
    signal,
  });
  if (!ownedExecution) {
    return false;
  }

  // Phase 2: Cleanup runs only after cancellation owns the parent document.
  // Any transient error leaves `cancellationCleanupPending: true` so retry resumes here.
  if (stepExecutionRepository) {
    const cancellationReason =
      cancelMetadata?.cancellationReason ??
      ownedExecution.cancellationReason ??
      'Workflow cancelled.';
    const finishedAt = ownedExecution.finishedAt ?? new Date().toISOString();

    await closeNonTerminalStepsOnCancel({
      execution: ownedExecution,
      stepExecutionRepository,
      cancelChildExecution,
      cancellationReason,
      finishedAt,
      signal,
    });

    signal?.throwIfAborted();
    await workflowExecutionRepository.updateWorkflowExecution({
      id: execution.id,
      context: {
        ...ownedExecution.context,
        cancellationCleanupPending: false,
      },
    });
  }

  await publishFinishedWorkflowExecution(ownedExecution);
  return true;
}
