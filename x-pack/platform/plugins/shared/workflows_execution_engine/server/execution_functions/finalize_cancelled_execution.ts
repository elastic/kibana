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

async function closeNonTerminalStepsOnCancel({
  execution,
  stepExecutionRepository,
  cancelChildExecution,
  cancellationReason,
  finishedAt,
}: {
  execution: EsWorkflowExecution;
  stepExecutionRepository: StepExecutionRepository;
  cancelChildExecution?: (childExecutionId: string) => Promise<void>;
  cancellationReason: string;
  finishedAt: string;
}): Promise<void> {
  const nonTerminalSteps =
    typeof stepExecutionRepository.getNonTerminalStepExecutionsByWorkflowExecution === 'function'
      ? await stepExecutionRepository.getNonTerminalStepExecutionsByWorkflowExecution(
          execution.id,
          execution.stepExecutionIds
        )
      : (
          await stepExecutionRepository.getStepExecutionsByWorkflowExecution(
            execution.id,
            execution.stepExecutionIds
          )
        ).filter((step) => !isTerminalStatus(step.status));

  // Durably cancel any synchronous child workflow referenced by a non-terminal
  // `workflow.execute` step before closing steps or publishing parent CANCELLED.
  if (cancelChildExecution) {
    for (const step of nonTerminalSteps) {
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
 * Directly transitions a non-terminal execution to `CANCELLED` and publishes
 * its finished event when no execution loop will observe `cancelRequested`
 * (`PENDING`/`QUEUED` in `cancelWorkflow`, or an orphaned run whose checkpoint
 * cannot enter `workflowRuntime.resume()`).
 */
export async function finalizeCancelledExecution({
  execution,
  workflowExecutionRepository,
  stepExecutionRepository,
  cancelChildExecution,
  cancelMetadata,
  refreshForQueueDrain = false,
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
  refreshForQueueDrain?: boolean;
}): Promise<void> {
  const finishedAt = new Date().toISOString();
  const cancellationReason =
    cancelMetadata?.cancellationReason ?? execution.cancellationReason ?? 'Workflow cancelled.';

  if (stepExecutionRepository) {
    await closeNonTerminalStepsOnCancel({
      execution,
      stepExecutionRepository,
      cancelChildExecution,
      cancellationReason,
      finishedAt,
    });
  }

  const startedAtMs = execution.startedAt ? Date.parse(execution.startedAt) : NaN;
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

  await workflowExecutionRepository.updateWorkflowExecution(
    {
      id: execution.id,
      ...terminalFields,
    },
    refreshForQueueDrain ? { refresh: 'wait_for' } : {}
  );
  await publishFinishedWorkflowExecution(execution, terminalFields);
}
