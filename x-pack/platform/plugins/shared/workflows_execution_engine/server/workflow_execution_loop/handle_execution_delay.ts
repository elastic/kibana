/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution, StackFrame } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { GraphNodeUnion } from '@kbn/workflows/graph';
import { isEnterStepTimeoutZone } from '@kbn/workflows/graph';
import {
  isResumeTaskSchedulingError,
  ResumeTaskSchedulingError,
} from './resume_task_scheduling_error';
import type { WorkflowExecutionLoopParams } from './types';
import { DEFAULT_WORKFLOW_TIMEOUT } from '../default_workflow_settings';
import { getResolvedStepTimeout } from '../step/timeout_zone_step/step_level/enter_step_timeout_zone_node_impl';
import {
  getHitlIdleDeadlineMsForNode,
  getHitlIdleDeadlineMsForStep,
} from '../step/wait_for_input_step/hitl_timeout_helpers';
import { abortableTimeout, parseDuration, TimeoutAbortedError } from '../utils';
import type { StepExecutionRuntime } from '../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionState } from '../workflow_context_manager/workflow_execution_state';
import type { RuntimeGraphView } from '../workflow_context_manager/workflow_runtime_graph';

const SHORT_DURATION_THRESHOLD = 1000 * 5; // 5 seconds
/** Claimable floor when the idle deadline is already due. Matches the HITL scheduler. */
const DUE_RESUME_FLOOR_MS = 500;

type IdleTimeoutHitlStep =
  | StepExecutionRuntime
  | {
      node: GraphNodeUnion;
      startedAt: string | undefined;
      state?: Record<string, unknown>;
    };

/** Returns the earliest deadline across the waiting step and its enclosing timeout scopes. */
export function getIdleTimeoutResumeDeadlineMs(
  params: {
    workflowExecutionGraph: Pick<RuntimeGraphView, 'getWorkflowLevelTimeout' | 'getNode'>;
    workflowExecutionState: Pick<WorkflowExecutionState, 'getStepExecutionsByStepId'>;
  },
  workflowExecution: EsWorkflowExecution,
  scopeStackFrames: StackFrame[],
  hitlStep: IdleTimeoutHitlStep
): number | undefined {
  const deadlineMs: number[] = [];

  const hitlDeadlineMs =
    'stepExecution' in hitlStep
      ? getHitlIdleDeadlineMsForStep(hitlStep)
      : getHitlIdleDeadlineMsForNode(hitlStep.node, hitlStep.startedAt, hitlStep.state);
  if (hitlDeadlineMs !== undefined) {
    deadlineMs.push(hitlDeadlineMs);
  }

  const workflowTimeoutStr = params.workflowExecutionGraph.getWorkflowLevelTimeout();
  if (workflowTimeoutStr && workflowExecution.startedAt) {
    deadlineMs.push(
      new Date(workflowExecution.startedAt).getTime() + parseDuration(workflowTimeoutStr)
    );
  }

  for (const frame of scopeStackFrames) {
    for (const scope of frame.nestedScopes) {
      const graphNode = params.workflowExecutionGraph.getNode(scope.nodeId);
      if (graphNode && isEnterStepTimeoutZone(graphNode)) {
        // The zone and its inner step share a step id, so pick the zone's own execution.
        const zoneExecution = params.workflowExecutionState
          .getStepExecutionsByStepId(graphNode.stepId)
          .filter(({ stepType }) => stepType === graphNode.stepType)
          .at(-1);
        if (zoneExecution?.startedAt) {
          const timeout = getResolvedStepTimeout(zoneExecution.state, graphNode.timeout);
          deadlineMs.push(new Date(zoneExecution.startedAt).getTime() + parseDuration(timeout));
        }
      }
    }
  }

  if (deadlineMs.length === 0) {
    return undefined;
  }

  return Math.min(...deadlineMs);
}

async function scheduleWorkflowGlobalTimeoutResumeTask(
  params: WorkflowExecutionLoopParams,
  workflowExecution: EsWorkflowExecution,
  hitlStep: IdleTimeoutHitlStep
): Promise<boolean> {
  const deadlineMs = getIdleTimeoutResumeDeadlineMs(
    params,
    workflowExecution,
    params.workflowExecutionCursor.currentStackFrames,
    hitlStep
  );
  if (deadlineMs === undefined) {
    return false;
  }

  const resumeAtMs = Math.max(deadlineMs, new Date().getTime() + DUE_RESUME_FLOOR_MS);

  try {
    await params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
      workflowExecution: workflowExecution as EsWorkflowExecution,
      resumeAt: new Date(resumeAtMs),
      fakeRequest: params.fakeRequest,
    });
    return true;
  } catch (error: unknown) {
    if (isResumeTaskSchedulingError(error)) throw error;
    params.workflowLogger.logWarn(
      `Failed to schedule idle-timeout resume (execution=${workflowExecution.id}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    // For user runs only a failed wake throws ResumeTaskSchedulingError. The extra timer is optional.
    return workflowExecution.effectiveIdentity?.type === 'user';
  }
}

/** Sync parents and user-mode approvals need an authenticated wake even without a timeout. */
const needsIdleWake = (status: ExecutionStatus, execution: EsWorkflowExecution): boolean =>
  status === ExecutionStatus.WAITING_FOR_CHILD ||
  (status === ExecutionStatus.WAITING_FOR_INPUT && execution.effectiveIdentity?.type === 'user');

async function armIdleWakeTask(
  params: WorkflowExecutionLoopParams,
  workflowExecution: EsWorkflowExecution
): Promise<void> {
  const startedAtMs = workflowExecution.startedAt
    ? new Date(workflowExecution.startedAt).getTime()
    : Date.now();
  const runAt = new Date(
    Math.max(
      startedAtMs + parseDuration(DEFAULT_WORKFLOW_TIMEOUT),
      Date.now() + DUE_RESUME_FLOOR_MS
    )
  );

  try {
    await params.workflowTaskManager.ensureWakeTask({
      executionId: workflowExecution.id,
      spaceId: workflowExecution.spaceId || 'default',
      fakeRequest: params.fakeRequest,
      runAt,
    });
  } catch (error: unknown) {
    if (workflowExecution.effectiveIdentity?.type === 'user') {
      throw new ResumeTaskSchedulingError(error);
    }
    params.workflowLogger.logWarn(
      `Failed to arm sync parent wake task (execution=${workflowExecution.id}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/**
 * Lost-wakeup handshake: after attempting to arm the parent's authenticated resume
 * task, re-read the sync child. If it already finished during arming, pull the
 * task's runAt to now so the parent does not sit until the workflow-level timeout.
 * Run even when scheduling reports failure: ensureWakeTask may have already armed
 * the wake task before a later timer operation threw.
 */
async function wakeIfSyncChildAlreadyTerminal(
  params: WorkflowExecutionLoopParams,
  childExecutionId: unknown
): Promise<void> {
  if (typeof childExecutionId !== 'string' || childExecutionId.length === 0) {
    return;
  }

  const parentExecution = params.workflowRuntime.getWorkflowExecution();
  const spaceId = parentExecution.spaceId || 'default';

  try {
    const child = await params.workflowExecutionRepository.getWorkflowExecutionById(
      childExecutionId,
      spaceId
    );
    if (!child || !isTerminalStatus(child.status)) {
      return;
    }

    await params.workflowTaskManager.runExistingResumeTask(parentExecution.id);
  } catch (error: unknown) {
    params.workflowLogger.logWarn(
      `Failed to wake parent after detecting terminal sync child ` +
        `(parent=${parentExecution.id}, child=${childExecutionId}): ${
          error instanceof Error ? error.message : String(error)
        }`
    );
  }
}

/**
 * Computes the next idle-timeout `runAt` when a resume loop ends while the execution is
 * still waiting (HITL / sync child). Used to re-arm the stable global-timeout task.
 */
export function getWorkflowIdleTimeoutResumeAtAfterLoop(
  params: WorkflowExecutionLoopParams
): Date | undefined {
  const workflowExecution = params.workflowRuntime.getWorkflowExecution();
  if (
    workflowExecution.status !== ExecutionStatus.WAITING_FOR_INPUT &&
    workflowExecution.status !== ExecutionStatus.WAITING_FOR_CHILD
  ) {
    return undefined;
  }

  const node = params.workflowRuntime.getCurrentNode();
  if (!node?.stepId) {
    return undefined;
  }

  const stepExecution = params.workflowExecutionState.getLatestStepExecution(node.stepId);
  const deadlineMs = getIdleTimeoutResumeDeadlineMs(
    params,
    workflowExecution,
    params.workflowExecutionCursor.currentStackFrames,
    {
      node,
      startedAt: stepExecution?.startedAt,
      state: stepExecution?.state,
    }
  );
  if (deadlineMs === undefined) {
    return undefined;
  }

  return new Date(Math.max(deadlineMs, Date.now() + DUE_RESUME_FLOOR_MS));
}

/**
 * Re-schedules the idle-timeout resume task after a `workflow:resume` run when the
 * execution is still waiting. Used for one-shot resume tasks (not the global-timeout task).
 */
export async function ensureWorkflowIdleTimeoutResumeAfterLoop(
  params: WorkflowExecutionLoopParams
): Promise<void> {
  const resumeAt = getWorkflowIdleTimeoutResumeAtAfterLoop(params);
  if (resumeAt === undefined) {
    const workflowExecution = params.workflowRuntime.getWorkflowExecution();
    if (!needsIdleWake(workflowExecution.status, workflowExecution)) return;
    await armIdleWakeTask(params, workflowExecution);
    if (workflowExecution.status !== ExecutionStatus.WAITING_FOR_CHILD) return;
    const node = params.workflowRuntime.getCurrentNode();
    if (node?.stepId) {
      const stepExecution = params.workflowExecutionState.getLatestStepExecution(node.stepId);
      await wakeIfSyncChildAlreadyTerminal(params, stepExecution?.state?.executionId);
    }
    return;
  }

  const workflowExecution = params.workflowRuntime.getWorkflowExecution();
  const node = params.workflowRuntime.getCurrentNode();

  try {
    await params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
      workflowExecution: workflowExecution as EsWorkflowExecution,
      resumeAt,
      fakeRequest: params.fakeRequest,
    });
  } catch (error: unknown) {
    params.workflowLogger.logWarn(
      `Failed to schedule idle-timeout resume (execution=${workflowExecution.id}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  if (workflowExecution.status === ExecutionStatus.WAITING_FOR_CHILD && node?.stepId) {
    const stepExecution = params.workflowExecutionState.getLatestStepExecution(node.stepId);
    await wakeIfSyncChildAlreadyTerminal(params, stepExecution?.state?.executionId);
  }
}

export async function handleExecutionDelay(
  params: WorkflowExecutionLoopParams,
  stepExecutionRuntime: StepExecutionRuntime
) {
  const workflowExecution = params.workflowRuntime.getWorkflowExecution();

  const stepStatus = stepExecutionRuntime.stepExecution?.status;
  if (
    stepStatus === ExecutionStatus.WAITING_FOR_INPUT ||
    stepStatus === ExecutionStatus.WAITING_FOR_CHILD
  ) {
    params.workflowExecutionState.updateWorkflowExecution({
      status: stepStatus,
    });

    const scheduledResume = await scheduleWorkflowGlobalTimeoutResumeTask(
      params,
      workflowExecution,
      stepExecutionRuntime
    );
    if (!scheduledResume && needsIdleWake(stepStatus, workflowExecution)) {
      await armIdleWakeTask(params, workflowExecution);
    }
    if (stepStatus === ExecutionStatus.WAITING_FOR_CHILD) {
      await wakeIfSyncChildAlreadyTerminal(
        params,
        stepExecutionRuntime.stepExecution?.state?.executionId
      );
    }

    params.workflowExecutionCursor.stop();
    return;
  }

  if (
    !stepExecutionRuntime.stepExecution ||
    stepExecutionRuntime.stepExecution.status !== ExecutionStatus.WAITING
  ) {
    return;
  }
  const resumeAtFromState = stepExecutionRuntime.stepExecution.state?.resumeAt;
  // When set, skip in-process sleep for short delays and schedule a resume task so this task
  // is not held for the full wait (see enterWaitUntil forceTaskSchedule).
  const forceTaskScheduleFromState = stepExecutionRuntime.stepExecution.state?.forceTaskSchedule;

  if (typeof resumeAtFromState !== 'string') {
    return;
  }

  const resumeAt = new Date(resumeAtFromState);
  const now = new Date();
  const diff = resumeAt.getTime() - now.getTime();

  // In-process wait: keep workflow RUNNING. Persistence already flushes while
  // the cursor is executing; setting WAITING here races cancel/drop occupancy.
  if (!forceTaskScheduleFromState && diff < SHORT_DURATION_THRESHOLD) {
    const timeout = diff > 0 ? diff : 0;

    try {
      await abortableTimeout(timeout, stepExecutionRuntime.abortController.signal);
    } catch (error) {
      if (error instanceof TimeoutAbortedError) {
        // Delay was interrupted (e.g. by a timeout or cancellation).
        // Leave workflow status as-is: cancel/timeout monitors own CANCELLED / TIMED_OUT.
        return;
      }

      throw error;
    }
    return;
  }

  params.workflowExecutionState.updateWorkflowExecution({
    status: ExecutionStatus.WAITING,
  });
  // Wake at the earlier of the wait end and the enclosing timeout. The step's
  // stored resumeAt stays the real wait end, so this wake is a timeout check.
  const deadlineMs = getIdleTimeoutResumeDeadlineMs(
    params,
    workflowExecution,
    params.workflowExecutionCursor.currentStackFrames,
    stepExecutionRuntime
  );
  const chosenMs =
    deadlineMs === undefined ? resumeAt.getTime() : Math.min(resumeAt.getTime(), deadlineMs);
  const scheduledResumeAt = new Date(
    chosenMs <= now.getTime() ? now.getTime() + DUE_RESUME_FLOOR_MS : chosenMs
  );
  try {
    await params.workflowTaskManager.scheduleResumeTask({
      workflowExecution: workflowExecution as EsWorkflowExecution,
      resumeAt: scheduledResumeAt,
      fakeRequest: params.fakeRequest,
    });
  } catch (error) {
    throw new ResumeTaskSchedulingError(error);
  }
  // Execution loop should stop here so the workflow can be resumed later
  params.workflowExecutionCursor.stop();
}
