/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pRetry from 'p-retry';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowExecutionNotFoundError,
  WorkflowResumeNotAppliedError,
} from '@kbn/workflows/common/errors';
import { resolveResumeRequest } from '../lib/resolve_resume_request';
import {
  discardedResumeInput,
  hasStaleResumeInput,
  type RevertResumeContextResult,
} from '../repositories/resume_context_revert';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { InternalResumeWorkflowExecution, ResumeWorkflowExecutionResponse } from '../types';
import { getWaitingStepExecutionId } from '../workflow_context_manager/step_execution_id';
import {
  FAST_RESUME_WINDOW_MS,
  isFastResume,
  type WorkflowTaskManager,
} from '../workflow_task_manager/workflow_task_manager';

/** Three handoff attempts, 100-200ms and then 400-800ms apart. */
const HANDOFF_RETRY_OPTIONS = {
  retries: 2,
  minTimeout: 100,
  factor: 4,
  randomize: true,
  // No attempt starts after this: a failing Task Manager call can take a whole ES timeout.
  maxRetryTime: 5_000,
} as const;

export interface ResumeWaitingWorkflowExecutionDeps {
  workflowExecutionRepository: Pick<
    WorkflowExecutionRepository,
    | 'getWorkflowExecutionWithVersion'
    | 'tryUpdateWorkflowExecutionWithVersion'
    | 'tryRevertResumeContext'
  >;
  workflowTaskManager: Pick<WorkflowTaskManager, 'isResumeInProgress'>;
  internalResumeWorkflowExecution: InternalResumeWorkflowExecution;
  assertLicensed: () => Promise<void>;
  assertOwnerCanResume: (execution: EsWorkflowExecution) => Promise<void>;
  resolveResumedBy: (request: KibanaRequest | undefined) => Promise<string>;
  logger: Logger;
}

export interface ResumeWaitingWorkflowExecutionParams {
  executionId: string;
  spaceId: string;
  input: Record<string, unknown>;
  request?: KibanaRequest;
  resumedBy?: string;
  stepExecutionId?: string;
  fastResume?: boolean;
}

interface PreparedResume {
  revision: { seqNo: number; primaryTerm: number };
  execution: EsWorkflowExecution;
  resumedBy: string;
  resumedAt: string;
  resumeContext: Record<string, unknown>;
  /** The request an interactive resume hands off with. */
  handOffRequest?: KibanaRequest;
}

type ResumeProgress = 'in_progress' | 'idle' | 'unknown';

const toMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const executionChanged = (executionId: string) =>
  new WorkflowResumeNotAppliedError(
    executionId,
    new WorkflowExecutionInvalidStatusError(
      executionId,
      'execution changed',
      ExecutionStatus.WAITING_FOR_INPUT
    )
  );

const getWaitingCheckpoint = async (
  { workflowExecutionRepository: repository, logger }: ResumeWaitingWorkflowExecutionDeps,
  executionId: string,
  spaceId: string,
  stepExecutionId?: string
) => {
  const snapshot = await repository.getWorkflowExecutionWithVersion(executionId, spaceId);
  if (!snapshot) {
    throw new WorkflowExecutionNotFoundError(executionId);
  }

  const { execution } = snapshot;
  if (execution.status !== ExecutionStatus.WAITING_FOR_INPUT) {
    throw new WorkflowExecutionInvalidStatusError(
      executionId,
      execution.status,
      ExecutionStatus.WAITING_FOR_INPUT
    );
  }

  // Freshness guard: a waitForInput step whose parent workflow already
  // terminated (timeout, cancel, external failure) can leave the execution
  // doc with `status: waiting_for_input` but `finishedAt` set — writing
  // resumeInput and scheduling a resume task in that state is a no-op that
  // silently swallows the analyst's response. Reject explicitly so the
  // caller sees a 409 and can surface a real error.
  if (execution.finishedAt || execution.cancelRequested) {
    throw new WorkflowExecutionInvalidStatusError(
      executionId,
      execution.finishedAt
        ? `${execution.status} (already finished at ${execution.finishedAt})`
        : 'cancellation requested',
      ExecutionStatus.WAITING_FOR_INPUT
    );
  }

  const waitingStepId = getWaitingStepExecutionId(executionId, execution);
  if (stepExecutionId !== undefined && waitingStepId !== stepExecutionId) {
    throw new WorkflowExecutionInvalidStatusError(
      executionId,
      'waiting on another step',
      ExecutionStatus.WAITING_FOR_INPUT
    );
  }

  if (!hasStaleResumeInput(executionId, execution)) return { ...snapshot, waitingStepId };

  // ES merges objects. Remove an earlier wait's answer before writing the new answer,
  // otherwise omitted fields can inherit values from the old response.
  const { seqNo, primaryTerm } = snapshot;
  const cleared = await repository.tryUpdateWorkflowExecutionWithVersion(
    { id: executionId, context: { ...execution.context, ...discardedResumeInput } },
    { seqNo, primaryTerm },
    { refresh: false }
  );
  if (!cleared) throw executionChanged(executionId);
  logger.warn(
    `Discarded stale resume input from a previous step of workflow execution ${executionId}`
  );
  const fresh = await repository.getWorkflowExecutionWithVersion(executionId, spaceId);
  if (
    !fresh ||
    fresh.execution.status !== ExecutionStatus.WAITING_FOR_INPUT ||
    fresh.execution.finishedAt ||
    fresh.execution.cancelRequested ||
    fresh.execution.context?.resumeInput != null ||
    getWaitingStepExecutionId(executionId, fresh.execution) !== waitingStepId
  ) {
    throw executionChanged(executionId);
  }
  return { ...fresh, waitingStepId };
};

const prepareResume = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  {
    executionId,
    spaceId,
    input,
    request,
    resumedBy,
    stepExecutionId,
    fastResume,
  }: ResumeWaitingWorkflowExecutionParams
): Promise<PreparedResume> => {
  await deps.assertLicensed();

  const { execution, seqNo, primaryTerm, waitingStepId } = await getWaitingCheckpoint(
    deps,
    executionId,
    spaceId,
    stepExecutionId
  );

  const handOffRequest = resolveResumeRequest(execution, request);
  if (
    execution.effectiveIdentity?.type === 'user' &&
    execution.effectiveIdentity.mode === 'owner'
  ) {
    await deps.assertOwnerCanResume(execution);
  }
  const resolvedResumedBy = resumedBy ?? (await deps.resolveResumedBy(request));
  const resumedAt = new Date().toISOString();

  return {
    execution,
    revision: { seqNo, primaryTerm },
    resumedBy: resolvedResumedBy,
    resumedAt,
    ...(handOffRequest ? { handOffRequest } : {}),
    resumeContext: {
      ...execution.context,
      resumeInput: input,
      resumeInputStepExecutionId: waitingStepId ?? null,
      resumeInputStepResumedAt: waitingStepId ? resumedAt : null,
      resumedBy: resolvedResumedBy,
      resumedAt,
      pendingInteractiveResume: request !== undefined,
      // Only opted-in Kibana UI answers pay for forced task-index refreshes; API callers poll as usual.
      // Always written, so an answer that doesn't qualify ends a window an earlier one opened.
      fastResumeUntil:
        fastResume === true && request?.isInternalApiRequest === true && execution.managed === true
          ? Date.now() + FAST_RESUME_WINDOW_MS
          : null,
    },
  };
};

/** The new answer has not been written yet, so preflight failures can release the claim. */
const prepareClaimedResume = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  params: ResumeWaitingWorkflowExecutionParams
): Promise<PreparedResume> => {
  try {
    return await prepareResume(deps, params);
  } catch (error) {
    if (
      error instanceof WorkflowResumeNotAppliedError ||
      error instanceof WorkflowExecutionNotFoundError ||
      error instanceof WorkflowExecutionInvalidStatusError
    ) {
      throw error;
    }
    throw new WorkflowResumeNotAppliedError(params.executionId, error);
  }
};

const handOffWithRetry = (
  deps: ResumeWaitingWorkflowExecutionDeps,
  { executionId, spaceId }: ResumeWaitingWorkflowExecutionParams,
  { resumeContext, handOffRequest }: PreparedResume
): Promise<void> =>
  pRetry(
    () =>
      deps.internalResumeWorkflowExecution(executionId, spaceId, undefined, handOffRequest, {
        isUserInteractive: true,
        ...(isFastResume(resumeContext) ? { requestImmediateClaim: true } : {}),
      }),
    {
      ...HANDOFF_RETRY_OPTIONS,
      onFailedAttempt: (error) => {
        deps.logger.warn(
          `Handing the resume of workflow execution ${executionId} to Task Manager failed on attempt ${error.attemptNumber}: ${error.message}`
        );
      },
    }
  );

const getResumeProgress = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  executionId: string
): Promise<ResumeProgress> => {
  try {
    return (await deps.workflowTaskManager.isResumeInProgress(executionId))
      ? 'in_progress'
      : 'idle';
  } catch (error) {
    deps.logger.error(
      `Could not tell whether workflow execution ${executionId} is already resuming: ${toMessage(
        error
      )}`
    );
    return 'unknown';
  }
};

const revertResumeContext = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  { executionId, spaceId }: ResumeWaitingWorkflowExecutionParams,
  { execution, resumedBy, resumedAt }: PreparedResume
): Promise<RevertResumeContextResult | 'error'> => {
  try {
    return await deps.workflowExecutionRepository.tryRevertResumeContext({
      workflowExecutionId: executionId,
      spaceId,
      resumedBy,
      resumedAt,
      previousContext: execution.context,
    });
  } catch (error) {
    deps.logger.error(
      `Failed to revert the resume of workflow execution ${executionId}: ${toMessage(error)}`
    );
    return 'error';
  }
};

/**
 * Decides the outcome of a response that could not be handed off: one a runner has or is about to
 * get is a success, one taken back is not applied, and anything uncertain keeps the failure.
 */
const settleFailedHandOff = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  params: ResumeWaitingWorkflowExecutionParams,
  prepared: PreparedResume,
  failure: unknown,
  { checkProgress }: { checkProgress: boolean }
): Promise<ResumeWorkflowExecutionResponse> => {
  const { executionId } = params;
  const progress = checkProgress ? await getResumeProgress(deps, executionId) : 'idle';
  const state = progress === 'idle' ? await revertResumeContext(deps, params, prepared) : progress;
  const details = `(${state}): ${toMessage(failure)}`;

  switch (state) {
    case 'in_progress':
    case 'consumed':
    case 'in_flight':
      deps.logger.warn(
        `Resume of workflow execution ${executionId} reached a runner despite failing ${details}`
      );
      return { resumedBy: prepared.resumedBy };
    case 'reverted':
    case 'not_pending':
    case 'not_found':
      deps.logger.warn(`Resume of workflow execution ${executionId} was not applied ${details}`);
      throw new WorkflowResumeNotAppliedError(executionId, failure);
    case 'unknown':
    case 'conflict':
    case 'error':
      deps.logger.error(
        `Resume of workflow execution ${executionId} failed and its response was kept ${details}`
      );
      throw failure;
  }
};

/**
 * Stores a response for an execution waiting for input and hands it to Task Manager. An interactive
 * resume whose handoff keeps failing is reverted, and then rejected with
 * `WorkflowResumeNotAppliedError`, so the caller can release its claim on the waiting step.
 */
export const resumeWaitingWorkflowExecution = async (
  deps: ResumeWaitingWorkflowExecutionDeps,
  params: ResumeWaitingWorkflowExecutionParams
): Promise<ResumeWorkflowExecutionResponse> => {
  const { executionId, spaceId, request } = params;

  const prepared = await prepareClaimedResume(deps, params);

  // Verification can outlive this wait. Never retry the write against a newer checkpoint.
  let applied: boolean;
  try {
    applied = await deps.workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion(
      { id: executionId, context: prepared.resumeContext },
      prepared.revision,
      { refresh: false }
    );
  } catch (error) {
    // A failed write may still have landed, so only the revert can tell what is pending.
    return settleFailedHandOff(deps, params, prepared, error, { checkProgress: false });
  }
  if (!applied) {
    throw executionChanged(executionId);
  }
  if (!request) {
    await deps.internalResumeWorkflowExecution(executionId, spaceId, undefined);
    return { resumedBy: prepared.resumedBy };
  }

  try {
    await handOffWithRetry(deps, params, prepared);
  } catch (error) {
    return settleFailedHandOff(deps, params, prepared, error, { checkProgress: true });
  }

  return { resumedBy: prepared.resumedBy };
};
