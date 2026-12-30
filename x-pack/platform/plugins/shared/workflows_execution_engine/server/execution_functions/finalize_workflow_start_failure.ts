/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { type EsWorkflowExecution, ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

interface FinalizeParams {
  workflowRunId: string;
  spaceId: string;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  /** On a final task attempt, do not let step-storage failures block terminalizing the execution. */
  bestEffortStepCleanup?: boolean;
  logger?: Logger;
  signal?: AbortSignal;
}

export const finalizeWorkflowStartFailure = ({
  error,
  ...params
}: FinalizeParams & { error: { type: string; message: string } }) =>
  finalizeWithoutRunner(params, error);

export const finalizeOrphanedCancellation = (params: FinalizeParams) =>
  finalizeWithoutRunner(params);

/** Finish without loading a checkpoint. Only a start failure may write FAILED. */
async function finalizeWithoutRunner(
  {
    workflowRunId,
    spaceId,
    workflowExecutionRepository,
    stepExecutionRepository,
    bestEffortStepCleanup = false,
    logger,
    signal,
  }: FinalizeParams,
  error?: { type: string; message: string }
): Promise<EsWorkflowExecution | null> {
  const runStepCleanup = async (cleanup: () => Promise<void>): Promise<void> => {
    throwIfWorkflowTaskAborted(signal);
    try {
      await cleanup();
    } catch (stepError) {
      throwIfWorkflowTaskAborted(signal);
      if (!bestEffortStepCleanup) {
        throw stepError;
      }
      logger?.warn(
        `Step cleanup failed on final attempt while finalizing workflow execution ${workflowRunId}; continuing with terminal execution status: ${
          stepError instanceof Error ? stepError.message : String(stepError)
        }`
      );
    }
  };

  const cancelSteps = async (execution: EsWorkflowExecution): Promise<void> => {
    const steps = await stepExecutionRepository.getStepExecutionsByWorkflowExecution(
      execution.id,
      execution.stepExecutionIds
    );
    throwIfWorkflowTaskAborted(signal);
    const finishedAt = new Date().toISOString();
    await stepExecutionRepository.bulkUpsert(
      steps
        .filter(
          (step) =>
            !isTerminalStatus(step.status) ||
            // A stale start-failure write may have landed after cancellation won.
            (error && step.status === ExecutionStatus.FAILED && step.error?.type === error.type)
        )
        .map((step) => ({
          id: step.id,
          status: ExecutionStatus.CANCELLED,
          error: {
            type: 'WorkflowCancelled',
            message: execution.cancellationReason ?? 'Workflow cancelled.',
          },
          finishedAt,
        }))
    );
  };

  // Read once more after the last conflict so a winning cancellation repairs stale step writes.
  for (let attempt = 0; attempt <= 3; attempt++) {
    throwIfWorkflowTaskAborted(signal);
    const current = await workflowExecutionRepository.getWorkflowExecutionWithVersion(
      workflowRunId,
      spaceId
    );
    if (!current) return null;
    const { execution, seqNo, primaryTerm } = current;
    if (!error && (execution.status !== ExecutionStatus.RUNNING || !execution.cancelRequested)) {
      return null;
    }
    if (isTerminalStatus(execution.status)) {
      if (execution.status === ExecutionStatus.CANCELLED) {
        await runStepCleanup(() => cancelSteps(execution));
      }
      return null;
    }
    const failure = execution.cancelRequested ? null : error;
    if (!failure) await runStepCleanup(() => cancelSteps(execution));
    if (attempt === 3) break;
    // A pending run never started, so it gives its trigger quota back when it fails before running.
    const releasesQuota =
      execution.status === ExecutionStatus.PENDING && Boolean(execution.quotaKey);
    const terminalExecution: EsWorkflowExecution = {
      ...execution,
      status: failure ? ExecutionStatus.FAILED : ExecutionStatus.CANCELLED,
      finishedAt: new Date().toISOString(),
      error: failure ?? execution.error,
      context: { ...execution.context, serviceAccountFailureCleanupPending: true },
      ...(releasesQuota && { quotaKey: null }),
    };
    // Complete step cleanup before publishing the status that stops UI polling.
    if (failure) {
      await runStepCleanup(() =>
        stepExecutionRepository.markNonTerminalStepsFailed(
          execution.id,
          failure,
          execution.stepExecutionIds
        )
      );
    }
    throwIfWorkflowTaskAborted(signal);
    const updated = await workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion(
      {
        id: execution.id,
        status: terminalExecution.status,
        finishedAt: terminalExecution.finishedAt,
        error: terminalExecution.error,
        context: terminalExecution.context,
        ...(releasesQuota && { quotaKey: null }),
      },
      { seqNo, primaryTerm }
    );
    if (updated) {
      await publishFinishedWorkflowExecution(terminalExecution);
      return terminalExecution;
    }
  }
  throw new Error(`Workflow execution ${workflowRunId} kept changing during finalization.`);
}
