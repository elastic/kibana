/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus, WORKFLOW_EXECUTE_STEP_TYPE } from '@kbn/workflows';
import { WorkflowExecutionNotFoundError } from '@kbn/workflows/common/errors';
import { cancelWorkflow } from './cancel_workflow';
import { handlePostExecutionLoop } from './handle_post_execution_loop';
import type { WorkflowsMeteringService } from '../metering';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type { InternalResumeWorkflowExecution } from '../types';
import type { ContextDependencies } from '../workflow_context_manager/types';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

export interface FinalizeCancelledWorkflowExecutionParams {
  execution: EsWorkflowExecution;
  spaceId: string;
  logger: Logger;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
  meteringService?: WorkflowsMeteringService;
  cloudSetup?: ContextDependencies['cloudSetup'];
  /** Optional cancel handler when the caller has an engine handle and request context. */
  cancelChildExecution?: (childExecutionId: string) => Promise<void>;
  /** Optional event queue flush hook when invoked from inside `resumeWorkflow`. */
  flushEvents?: () => Promise<void>;
}

/**
 * Finalizes a cancelled workflow execution directly without re-entering the execution loop
 * or overwriting `currentNodeId`. Cancels active synchronous child workflows durably before
 * closing non-terminal steps and publishing the terminal `CANCELLED` status.
 */
export const finalizeCancelledWorkflowExecution = async ({
  execution,
  spaceId,
  logger,
  workflowExecutionRepository,
  stepExecutionRepository,
  workflowTaskManager,
  internalResumeWorkflowExecution,
  meteringService,
  cloudSetup,
  cancelChildExecution,
  flushEvents,
}: FinalizeCancelledWorkflowExecutionParams): Promise<void> => {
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

  // Discover synchronous child workflows both from persisted `workflow.execute` step state
  // and from child executions whose lineage points back to this parent (covers a crash between
  // creating the child execution and flushing `step.state.executionId` on the parent step).
  const childExecutionIds = new Set<string>();
  for (const step of nonTerminalSteps) {
    if (
      step.stepType === WORKFLOW_EXECUTE_STEP_TYPE &&
      typeof step.state?.executionId === 'string' &&
      step.state.executionId.length > 0
    ) {
      childExecutionIds.add(step.state.executionId);
    }
  }

  if (typeof workflowExecutionRepository.getActiveSyncChildExecutionIdsByParent === 'function') {
    const persistedChildIds =
      await workflowExecutionRepository.getActiveSyncChildExecutionIdsByParent(
        execution.id,
        spaceId
      );
    for (const childId of persistedChildIds) {
      childExecutionIds.add(childId);
    }
  }

  // Persist child cancellation before closing parent steps or publishing parent CANCELLED.
  // Propagate transient failures so Task Manager retries while the parent & step remain open.
  for (const childExecutionId of childExecutionIds) {
    try {
      if (cancelChildExecution) {
        await cancelChildExecution(childExecutionId);
      } else {
        await cancelWorkflow({
          workflowExecutionId: childExecutionId,
          spaceId,
          workflowExecutionRepository,
          workflowTaskManager,
          logger,
        });
      }
    } catch (error) {
      if (!(error instanceof WorkflowExecutionNotFoundError)) {
        throw error;
      }
    }
  }

  const finishedAt = new Date().toISOString();
  if (nonTerminalSteps.length > 0) {
    await stepExecutionRepository.bulkUpsert(
      nonTerminalSteps.map((step) => ({
        id: step.id,
        status: ExecutionStatus.CANCELLED,
        error: {
          type: 'WorkflowCancelled',
          message: execution.cancellationReason ?? 'Workflow cancelled.',
        },
        finishedAt,
      }))
    );
  }

  const startedAtMs = execution.startedAt ? Date.parse(execution.startedAt) : NaN;
  const duration = Number.isFinite(startedAtMs)
    ? Math.max(0, Date.parse(finishedAt) - startedAtMs)
    : 0;
  const refreshForQueueDrain =
    Boolean(execution.concurrencyGroupKey) &&
    execution.workflowDefinition?.settings?.concurrency?.strategy === 'queue';

  await workflowExecutionRepository.updateWorkflowExecution(
    {
      id: execution.id,
      status: ExecutionStatus.CANCELLED,
      finishedAt,
      duration,
    },
    refreshForQueueDrain ? { refresh: 'wait_for' } : {}
  );
  await publishFinishedWorkflowExecution(execution, {
    status: ExecutionStatus.CANCELLED,
    finishedAt,
    duration,
  });

  if (flushEvents) {
    await flushEvents();
  }

  await handlePostExecutionLoop({
    workflowRunId: execution.id,
    spaceId,
    logger,
    workflowExecutionRepository,
    stepExecutionRepository,
    internalResumeWorkflowExecution,
    workflowTaskManager,
    meteringService,
    cloudSetup,
  });
};
