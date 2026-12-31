/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 } from 'uuid';
import { type KibanaRequest, SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  type ConcreteTaskInstance,
  type RunSoonOptions,
  TaskAlreadyRunningError,
  type TaskManagerStartContract,
  TaskPriority,
  TaskStatus,
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { getWorkflowRunTaskId } from './get_workflow_run_task_id';
import { WORKFLOW_RESUME_TASK_TYPE, WORKFLOW_RUN_TASK_TYPE } from './types';
import type { ResumeWorkflowExecutionParams, StartWorkflowExecutionParams } from './types';
import { resolveQueueTtlMs } from '../concurrency/queue_concurrency_utils';
import {
  getWorkflowOriginalRequest,
  getWorkflowTaskRunAs,
  type WorkflowTaskRunAs,
} from '../service_account_execution';
import { generateExecutionTaskScope } from '../utils';
import { ResumeTaskSchedulingError } from '../workflow_execution_loop/resume_task_scheduling_error';

export { getWorkflowRunTaskId } from './get_workflow_run_task_id';

type ScheduleOptions = NonNullable<Parameters<TaskManagerStartContract['schedule']>[1]>;

// Task Manager's `TaskCredential.type` for a task that runs as a service account workload.
const SERVICE_ACCOUNT_CREDENTIAL_TYPE = 'service_account';

/** A task of an execution started by a service account runs as the execution's binding. */
const runAsFields = (
  request: KibanaRequest | undefined,
  runAs: WorkflowTaskRunAs | undefined = request && getWorkflowTaskRunAs(request)
): { runAs?: WorkflowTaskRunAs } => (runAs ? { runAs } : {});

/** Other tasks clone the caller's API key, which a service account's credential is not. */
const cloneApiKeyOptions = (
  request: KibanaRequest | undefined,
  options: Omit<ScheduleOptions, 'request' | 'cloneApiKey'> = {}
): ScheduleOptions | undefined =>
  request && !getWorkflowTaskRunAs(request)
    ? { request: getWorkflowOriginalRequest(request), cloneApiKey: true, ...options }
    : undefined;

/** How long after a person answers a managed workflow's wait its chain keeps requesting claims. */
export const FAST_RESUME_WINDOW_MS = 60_000;

/**
 * `fastResumeUntil` is set when a person answers a managed workflow's wait from the UI, and
 * inherited unchanged by its sync children, so every task hop down and back up the chain
 * requests an immediate claim until the deadline passes.
 */
const getFastResumeUntil = (context?: Record<string, unknown> | null): number | undefined => {
  const until = context?.fastResumeUntil;
  return typeof until === 'number' && Date.now() < until ? until : undefined;
};

export const isFastResume = (context?: Record<string, unknown> | null): boolean =>
  getFastResumeUntil(context) !== undefined;

/** Context keys that pass a parent's unexpired fast resume on to a child. */
export const buildChildFastResumeContext = (
  context?: Record<string, unknown> | null
): { fastResumeUntil?: number } => {
  const fastResumeUntil = getFastResumeUntil(context);
  return fastResumeUntil === undefined ? {} : { fastResumeUntil };
};

export const getTaskPriority = (context?: Record<string, unknown> | null): TaskPriority =>
  context?.isUserInteractive === true || isFastResume(context)
    ? TaskPriority.UserInteractive
    : TaskPriority.Standard;

const toRunSoonOptions = ({
  isUserInteractive,
  requestImmediateClaim,
}: {
  isUserInteractive?: boolean;
  requestImmediateClaim?: boolean;
}): RunSoonOptions | undefined =>
  isUserInteractive || requestImmediateClaim
    ? {
        // A fast resume runs in the interactive lane, so a nudged claim is never queued behind it.
        priority: TaskPriority.UserInteractive,
        ...(requestImmediateClaim ? { requestImmediateClaim: true } : {}),
      }
    : undefined;

/** Stable task id so idle-timeout (workflow + enclosing step) resumes dedupe per execution. */
export const getWorkflowGlobalTimeoutResumeTaskId = (workflowExecutionId: string): string =>
  `workflow-global-timeout-${workflowExecutionId}`;

/**
 * Stable task id / deduplication key for any immediate `workflow:resume` (no runAt).
 * Task Manager owns this document throughout the run; callers must never replace it.
 * While the execution is not terminal the runner stays parked between resumes.
 * Only approvals for legacy and service-account runs replace the parked caller key.
 */
export const getWorkflowImmediateResumeTaskId = (workflowExecutionId: string): string =>
  `workflow-immediate-resume-${workflowExecutionId}`;

/** Stable authenticated wake-up retained until its workflow execution is terminal. */
export const getWorkflowWakeTaskId = (executionId: string): string =>
  `workflow-wake-${executionId}`;

export const WORKFLOW_WAKE_POLL_INTERVAL_MS = 30_000;

/** Lead time within which an idle task counts as about to be claimed. */
const RESUME_TASK_DUE_GRACE_MS = 5_000;

/** Tasks beyond one page re-arm the wake task when they fire, which removes them. */
const REMOVE_EXECUTION_TASKS_PAGE_SIZE = 100;

/**
 * Parked runners only run when woken via `runSoon`; the far-future runAt keeps Task Manager
 * from claiming them on its own.
 */
export const WORKFLOW_PARKED_RUNNER_DELAY_MS = 365 * 24 * 60 * 60 * 1000;

export class WorkflowTaskManager {
  constructor(private taskManager: TaskManagerStartContract) {}

  /**
   * Schedules or updates a single `workflow:resume` at the earliest idle deadline (HITL /
   * sync child). Skips TM writes when runAt and params already match.
   *
   * Uses `taskManager.get` once per schedule attempt to dedupe: callers invoke this when
   * entering `handleExecutionDelay` after a step completes (once per `runNode` pass while the
   * workflow is waiting), not in an inner hot loop over unchanged state.
   */
  async scheduleWorkflowGlobalTimeoutResumeTask({
    workflowExecution,
    resumeAt,
    fakeRequest,
  }: {
    workflowExecution: EsWorkflowExecution;
    resumeAt: Date;
    fakeRequest: KibanaRequest;
  }): Promise<{ taskId: string }> {
    const taskId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecution.id);
    const desiredRunAtMs = resumeAt.getTime();
    try {
      await this.ensureWakeTask({
        executionId: workflowExecution.id,
        spaceId: workflowExecution.spaceId,
        fakeRequest,
        runAt: resumeAt,
      });
    } catch (error) {
      if (workflowExecution.effectiveIdentity?.type === 'user')
        throw new ResumeTaskSchedulingError(error);
      throw error;
    }

    try {
      const existing = await this.taskManager.get(taskId);
      if (existing.status === TaskStatus.Running || existing.status === TaskStatus.Claiming) {
        // Do not replace a claimed notification. Preserve the next deadline in
        // a separate notification if the current one has not finished dispatching.
        return this.scheduleResumeTask({ workflowExecution, resumeAt, fakeRequest });
      }

      if (existing.runAt != null) {
        const existingRunAtMs = new Date(existing.runAt).getTime();
        const params = existing.params as ResumeWorkflowExecutionParams | undefined;
        if (
          existing.taskType === WORKFLOW_RESUME_TASK_TYPE &&
          existingRunAtMs === desiredRunAtMs &&
          params?.workflowRunId === workflowExecution.id &&
          params?.spaceId === workflowExecution.spaceId
        ) {
          return { taskId: existing.id };
        }
      }
    } catch (err) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(err)) {
        throw err;
      }
    }

    await this.taskManager.removeIfExists(taskId);

    const task = await this.taskManager.schedule(
      {
        id: taskId,
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        timeoutOverride: '1m',
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        } satisfies ResumeWorkflowExecutionParams,
        state: {},
        runAt: resumeAt,
        scope: generateExecutionTaskScope(workflowExecution as EsWorkflowExecution),
        ...runAsFields(fakeRequest),
      },
      cloneApiKeyOptions(fakeRequest)
    );

    return {
      taskId: task.id,
    };
  }

  // Persist caller task credentials; the pinned service account is reminted when execution resumes.
  async scheduleResumeTask({
    workflowExecution,
    resumeAt,
    fakeRequest,
  }: {
    workflowExecution: EsWorkflowExecution;
    resumeAt: Date;
    fakeRequest: KibanaRequest;
  }): Promise<{ taskId: string }> {
    const task = await this.taskManager.schedule(
      {
        id: v4(),
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        timeoutOverride: '1m',
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        } satisfies ResumeWorkflowExecutionParams,
        state: {},
        runAt: resumeAt,
        scope: generateExecutionTaskScope(workflowExecution as EsWorkflowExecution),
        ...runAsFields(fakeRequest),
      },
      cloneApiKeyOptions(fakeRequest)
    );

    return {
      taskId: task.id,
    };
  }

  /**
   * Schedules a dormant `workflow:run` for a queued execution using the trigger user's credentials.
   * The task runs at queue TTL unless promoted earlier via {@link promoteQueuedRunTask}.
   */
  async scheduleDormantQueuedRunTask({
    workflowExecution,
    request,
    runAs,
  }: {
    workflowExecution: EsWorkflowExecution;
    request: KibanaRequest;
    /** Set when a service account queued a bound execution: its credential can't be cloned. */
    runAs?: WorkflowTaskRunAs;
  }): Promise<{ taskId: string }> {
    if (!workflowExecution.id || !workflowExecution.spaceId) {
      throw new Error('Workflow execution must have id and spaceId to schedule a queued run task');
    }

    const triggeredBy = workflowExecution.triggeredBy || 'manual';
    const taskId = getWorkflowRunTaskId(workflowExecution.id, triggeredBy);
    const runAt = new Date(
      Date.now() + resolveQueueTtlMs(workflowExecution.workflowDefinition?.settings?.concurrency)
    );

    await this.taskManager.removeIfExists(taskId);

    const priority = getTaskPriority(workflowExecution.context);

    const task = await this.taskManager.schedule(
      {
        id: taskId,
        taskType: WORKFLOW_RUN_TASK_TYPE,
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        } satisfies StartWorkflowExecutionParams,
        state: {
          lastRunAt: null,
          lastRunStatus: null,
          lastRunError: null,
        },
        runAt,
        scope: generateExecutionTaskScope(workflowExecution),
        enabled: true,
        priority,
        ...runAsFields(request, runAs),
      },
      runAs ? undefined : cloneApiKeyOptions(request)
    );

    return { taskId: task.id };
  }

  async promoteQueuedRunTask({
    executionId,
    triggeredBy,
  }: {
    executionId: string;
    triggeredBy?: string;
  }): Promise<void> {
    await this.taskManager.runSoon(getWorkflowRunTaskId(executionId, triggeredBy || 'manual'));
  }

  /**
   * Returns true if Task Manager has at least one task for this execution scope that could still
   * run (idle, claiming, or running). Existence check only (`size: 1`).
   */
  async hasActiveTaskForExecution(workflowExecutionId: string): Promise<boolean> {
    const { docs } = await this.taskManager.fetch({
      size: 1,
      query: {
        bool: {
          filter: [
            {
              terms: {
                'task.status': [TaskStatus.Idle, TaskStatus.Claiming, TaskStatus.Running],
              },
            },
            {
              term: {
                'task.scope': `workflow:execution:${workflowExecutionId}`,
              },
            },
          ],
        },
      },
    });
    return docs.length > 0;
  }

  async removeQueuedRunTask({
    executionId,
    triggeredBy,
  }: {
    executionId: string;
    triggeredBy?: string;
  }): Promise<void> {
    await this.taskManager.removeIfExists(
      getWorkflowRunTaskId(executionId, triggeredBy || 'manual')
    );
  }

  /** Ensures the immediate runner exists without replacing an active Task Manager claim. */
  async scheduleImmediateResume({
    executionId,
    spaceId,
    fakeRequest,
    isUserInteractive,
    regenerateApiKey,
    ...params
  }: {
    executionId: string;
    spaceId: string;
    fakeRequest?: KibanaRequest;
    isUserInteractive?: boolean;
    regenerateApiKey?: boolean;
    runAs?: WorkflowTaskRunAs;
  }): Promise<{ taskId: string }> {
    const taskId = getWorkflowImmediateResumeTaskId(executionId);
    const priority = getTaskPriority({ isUserInteractive });
    // A caller that knows the identity of the execution's tasks passes it, even when it is none.
    const runAs =
      'runAs' in params ? params.runAs : await this.getHandoffRunAs(executionId, fakeRequest);

    await this.taskManager.ensureScheduled(
      {
        id: taskId,
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        params: { workflowRunId: executionId, spaceId } satisfies ResumeWorkflowExecutionParams,
        state: {},
        scope: [`workflow:execution:${executionId}`],
        priority,
        ...runAsFields(fakeRequest, runAs),
      },
      runAs
        ? undefined
        : cloneApiKeyOptions(fakeRequest, regenerateApiKey ? { regenerateApiKey: true } : {})
    );
    return { taskId };
  }

  /**
   * The `runAs` of the tasks that hand off a resume for `executionId`. An approver's request has
   * none, but a waiting execution's tasks may run as its binding, and Task Manager rejects updating
   * a task with another identity, so the identity comes from the tasks the execution already has.
   */
  private async getHandoffRunAs(
    executionId: string,
    request: KibanaRequest | undefined
  ): Promise<WorkflowTaskRunAs | undefined> {
    const requestRunAs = request && getWorkflowTaskRunAs(request);
    if (requestRunAs) {
      return requestRunAs;
    }
    const tasks = await this.taskManager.bulkGet([
      getWorkflowImmediateResumeTaskId(executionId),
      getWorkflowWakeTaskId(executionId),
      getWorkflowGlobalTimeoutResumeTaskId(executionId),
    ]);
    // A missing task has no identity to keep, but an unreadable one might run as the binding.
    const unreadable = tasks.find(
      (result) => result.tag === 'err' && result.error.error.statusCode !== 404
    );
    if (unreadable?.tag === 'err') {
      throw new Error(`Failed to read task ${unreadable.error.id} while resolving its identity`);
    }
    for (const result of tasks) {
      const { type, workloadType, workloadId, spaceId, expectedServiceAccountId } =
        (result.tag === 'ok' && result.value.credential) || {};
      if (type === SERVICE_ACCOUNT_CREDENTIAL_TYPE && workloadType && workloadId && spaceId) {
        return {
          workloadType,
          workloadId,
          spaceId,
          expectedServiceAccountId: expectedServiceAccountId ?? null,
        };
      }
    }
    return undefined;
  }

  /**
   * Removes the remaining tasks scoped to a terminal execution, releasing their API keys.
   * Skips active claims, since Task Manager cannot complete a task deleted mid-run; a claim
   * taken between the read and the removal only loses its completion write. Also skips tasks
   * awaiting a retry, which still finish the post-execution work of a failed attempt.
   */
  async removeTasksForExecution(
    executionId: string,
    { exceptTaskId }: { exceptTaskId?: string } = {}
  ): Promise<void> {
    const { docs } = await this.taskManager.fetch({
      size: REMOVE_EXECUTION_TASKS_PAGE_SIZE,
      query: {
        bool: {
          filter: [{ term: { 'task.scope': `workflow:execution:${executionId}` } }],
          must_not: [{ terms: { 'task.status': [TaskStatus.Running, TaskStatus.Claiming] } }],
        },
      },
    });
    const candidateIds = docs.map(({ id }) => id).filter((id) => id !== exceptTaskId);
    if (!candidateIds.length) return;

    // Search results can trail a fresh claim; re-read each candidate before removing it.
    const removableIds = (await this.taskManager.bulkGet(candidateIds))
      .flatMap((result) => (result.tag === 'ok' ? [result.value] : []))
      .filter(({ status, attempts }) => status === TaskStatus.Idle && attempts === 0)
      .map(({ id }) => id);
    if (!removableIds.length) return;

    await this.taskManager.bulkRemove(removableIds);
  }

  /** Returns false when a wake-up must be retried after the current runner releases its claim. */
  async tryRunImmediateResume({
    requestImmediateClaim,
    ...params
  }: {
    executionId: string;
    spaceId: string;
    fakeRequest?: KibanaRequest;
    isUserInteractive?: boolean;
    regenerateApiKey?: boolean;
    runAs?: WorkflowTaskRunAs;
    requestImmediateClaim?: boolean;
  }): Promise<boolean> {
    const { taskId } = await this.scheduleImmediateResume(params);
    const options = toRunSoonOptions({
      isUserInteractive: params.isUserInteractive,
      requestImmediateClaim,
    });
    try {
      const result = options
        ? await this.taskManager.runSoon(taskId, options)
        : await this.taskManager.runSoon(taskId);
      return !result?.conflict;
    } catch (error) {
      // The task may complete between ensureScheduled and runSoon. Neither a busy
      // claim nor deletion at completion means the wake-up has been consumed.
      if (
        error instanceof TaskAlreadyRunningError ||
        SavedObjectsErrorHelpers.isNotFoundError(error)
      ) {
        return false;
      }
      throw error;
    }
  }

  /** Persists a retryable wake-up when the immediate runner is already claimed. */
  async scheduleAndRunImmediateResume(params: {
    executionId: string;
    spaceId: string;
    fakeRequest?: KibanaRequest;
    isUserInteractive?: boolean;
    regenerateApiKey?: boolean;
    requestImmediateClaim?: boolean;
  }): Promise<void> {
    const runAs = await this.getHandoffRunAs(params.executionId, params.fakeRequest);
    if (await this.tryRunImmediateResume({ ...params, runAs })) return;
    await this.handOffToWakeTask({ ...params, runAs });
  }

  /** Wakes the retained wake task, which keeps retrying while the immediate runner is claimed. */
  async handOffToWakeTask(params: {
    executionId: string;
    spaceId: string;
    fakeRequest?: KibanaRequest;
    isUserInteractive?: boolean;
    runAs?: WorkflowTaskRunAs;
    requestImmediateClaim?: boolean;
  }): Promise<void> {
    await this.ensureWakeTask(params);
    try {
      await this.runSoonWithConflictRetry(
        getWorkflowWakeTaskId(params.executionId),
        toRunSoonOptions(params)
      );
    } catch (error) {
      // A claimed wake task is retained and polls again; it cannot delete this request on success.
      if (!(error instanceof TaskAlreadyRunningError)) throw error;
    }
  }

  /**
   * Whether a resume is already on its way: the immediate runner is claimed or about to be, or
   * the wake task that pokes a busy runner is claimed or due within its poll interval. Throws
   * when a task cannot be read, since a caller must not undo a resume it cannot rule out.
   */
  async isResumeInProgress(executionId: string): Promise<boolean> {
    const wakeTaskId = getWorkflowWakeTaskId(executionId);
    const results = await this.taskManager.bulkGet([
      getWorkflowImmediateResumeTaskId(executionId),
      wakeTaskId,
    ]);
    const now = Date.now();
    const isOnItsWay = ({ id, status, runAt }: ConcreteTaskInstance): boolean => {
      if (status === TaskStatus.Claiming || status === TaskStatus.Running) return true;
      // An idle wake task pokes the runner when it fires, so it counts if it fires within a poll.
      const dueWithinMs =
        id === wakeTaskId
          ? WORKFLOW_WAKE_POLL_INTERVAL_MS + RESUME_TASK_DUE_GRACE_MS
          : RESUME_TASK_DUE_GRACE_MS;
      return status === TaskStatus.Idle && runAt.getTime() <= now + dueWithinMs;
    };

    let unreadableTaskId: string | undefined;
    for (const result of results) {
      if (result.tag === 'ok') {
        if (isOnItsWay(result.value)) return true;
      } else if (result.error.error.statusCode !== 404) {
        // A missing task cannot be resuming anything, but an unreadable one might be.
        unreadableTaskId = result.error.id;
      }
    }

    if (unreadableTaskId !== undefined) {
      throw new Error(`Failed to read task ${unreadableTaskId} while checking for a resume`);
    }
    return false;
  }

  /** Ensures a retained wake task with cloned execution credentials exists before handoff. */
  async ensureWakeTask(params: {
    executionId: string;
    spaceId: string;
    fakeRequest?: KibanaRequest;
    runAt?: Date;
    runAs?: WorkflowTaskRunAs;
  }): Promise<void> {
    await this.taskManager.ensureScheduled(
      {
        id: getWorkflowWakeTaskId(params.executionId),
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        timeoutOverride: '1m',
        params: { workflowRunId: params.executionId, spaceId: params.spaceId },
        state: {},
        runAt: params.runAt ?? new Date(Date.now() + 1000),
        scope: [`workflow:execution:${params.executionId}`],
        ...runAsFields(params.fakeRequest, params.runAs),
      },
      params.runAs ? undefined : cloneApiKeyOptions(params.fakeRequest)
    );
  }

  /** Wakes an existing authenticated timer without creating a task lacking execution credentials. */
  async runExistingResumeTask(
    executionId: string,
    options: { requestImmediateClaim?: boolean; isUserInteractive?: boolean } = {}
  ): Promise<void> {
    const runSoonOptions = toRunSoonOptions(options);
    try {
      await this.runSoonWithConflictRetry(getWorkflowWakeTaskId(executionId), runSoonOptions);
      return;
    } catch (error) {
      if (error instanceof TaskAlreadyRunningError) return;
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) throw error;
    }
    // Older executions may only have the original authenticated timeout task.
    try {
      await this.runSoonWithConflictRetry(
        getWorkflowGlobalTimeoutResumeTaskId(executionId),
        runSoonOptions
      );
    } catch (error) {
      // Every claimed resume task installs the retained wake before it dispatches or exits.
      if (error instanceof TaskAlreadyRunningError) return;
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) throw error;
      // A claimed global notification can hand its next deadline to a separate
      // timer. That timer retains the identity needed for an external HITL resume.
      const { docs } = await this.taskManager.fetch({
        size: 1,
        query: {
          bool: {
            filter: [
              { term: { 'task.scope': `workflow:execution:${executionId}` } },
              { term: { 'task.taskType': WORKFLOW_RESUME_TASK_TYPE } },
              { term: { 'task.status': TaskStatus.Idle } },
            ],
          },
        },
      });
      if (!docs.length) throw error;
      try {
        await this.runSoonWithConflictRetry(docs[0].id, runSoonOptions);
      } catch (wakeError) {
        if (!(wakeError instanceof TaskAlreadyRunningError)) throw wakeError;
      }
    }
  }

  private async runSoonWithConflictRetry(taskId: string, options?: RunSoonOptions): Promise<void> {
    // Re-read after a conflicting update; never report a wake-up that was not accepted.
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = options
        ? await this.taskManager.runSoon(taskId, options)
        : await this.taskManager.runSoon(taskId);
      if (!result.conflict) return;
    }
    // Concurrent wake-ups conflict with each other; the winner already made the task due or a
    // runner claimed it, and either fires after this caller's state change.
    const { status, runAt } = await this.taskManager.get(taskId);
    if (
      status === TaskStatus.Claiming ||
      status === TaskStatus.Running ||
      (status === TaskStatus.Idle && runAt.getTime() <= Date.now() + RESUME_TASK_DUE_GRACE_MS)
    ) {
      return;
    }
    throw SavedObjectsErrorHelpers.createConflictError(
      'task',
      taskId,
      'Failed to wake resume task after conflicting updates'
    );
  }

  /** Check the initial runner by id. A scope search can be stale and includes the resume task itself. */
  async hasActiveInitialRunner(execution: EsWorkflowExecution): Promise<boolean> {
    if (execution.context?.inlineExecution) return true;

    const isActive = async (id: string, recurring = false): Promise<boolean> => {
      try {
        const task = await this.taskManager.get(id);
        if (task.status === TaskStatus.Idle) return !recurring;
        if (task.status !== TaskStatus.Running && task.status !== TaskStatus.Claiming) return false;
        return (
          !recurring || !execution.taskRunAt || task.runAt.toISOString() === execution.taskRunAt
        );
      } catch (error) {
        // A failed lookup cannot establish that the runner has gone away.
        return !SavedObjectsErrorHelpers.isNotFoundError(error);
      }
    };

    const runId = getWorkflowRunTaskId(execution.id, execution.triggeredBy);
    if (await isActive(runId)) return true;
    // Scheduled runs may run in the recurring task or as a separate run after queue promotion.
    return (
      execution.triggeredBy === 'scheduled' &&
      isActive(`workflow:${execution.workflowId}:scheduled`, true)
    );
  }

  /** True when a task for this execution is running or claiming, so its loop can still finalize. */
  async hasActiveExecutionTask(workflowExecutionId: string): Promise<boolean> {
    const { docs } = await this.taskManager.fetch({
      query: {
        bool: {
          must: [
            {
              term: {
                'task.scope': `workflow:execution:${workflowExecutionId}`,
              },
            },
            {
              terms: {
                'task.status': [TaskStatus.Running, TaskStatus.Claiming],
              },
            },
          ],
        },
      },
    });
    return docs.length > 0;
  }

  /** Returns whether it woke the execution, `false` when a task is active or there is none to wake. */
  async forceRunIdleTasks(
    workflowExecutionId: string,
    options?: { spaceId: string; fakeRequest: KibanaRequest }
  ): Promise<boolean> {
    const scopeTerm = {
      term: {
        'task.scope': `workflow:execution:${workflowExecutionId}`,
      },
    };

    const { docs: idleTasks } = await this.taskManager.fetch({
      query: {
        bool: {
          must: [
            {
              term: {
                'task.status': TaskStatus.Idle,
              },
            },
            scopeTerm,
          ],
        },
      },
    });

    const idleTasksToRun = idleTasks.filter(
      (idleTask) => idleTask.id !== getWorkflowGlobalTimeoutResumeTaskId(workflowExecutionId)
    );

    if (idleTasksToRun.length) {
      // TODO: To use bulkRunSoon once available
      // Search results can be stale: a task returned as idle may have started running since, in
      // which case it needs no wake.
      let woken = true;
      await Promise.all(
        idleTasksToRun.map((idleTask) =>
          this.taskManager.runSoon(idleTask.id).catch((error) => {
            if (!(error instanceof TaskAlreadyRunningError)) throw error;
            woken = false;
          })
        )
      );
      return woken;
    }

    // A newly scheduled wake task is available by ID before it appears in search.
    try {
      await this.runSoonWithConflictRetry(getWorkflowWakeTaskId(workflowExecutionId));
      return true;
    } catch (error) {
      if (error instanceof TaskAlreadyRunningError) return false;
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) throw error;
    }

    if (await this.hasActiveExecutionTask(workflowExecutionId)) {
      return false;
    }

    if (options?.spaceId) {
      await this.scheduleAndRunImmediateResume({
        executionId: workflowExecutionId,
        spaceId: options.spaceId,
        fakeRequest: options.fakeRequest,
      });
      return true;
    }
    return false;
  }
}
