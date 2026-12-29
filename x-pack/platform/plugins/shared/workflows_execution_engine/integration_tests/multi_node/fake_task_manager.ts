/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError, TaskStatus } from '@kbn/task-manager-plugin/server';
import type { TaskInstanceWithDeprecatedFields } from '@kbn/task-manager-plugin/server/task';

/**
 * An in-memory Task Manager shared by every simulated Kibana node of a `WorkflowCluster`.
 *
 * It models only the Task Manager behavior the workflow engine's multi-node protocol depends on:
 * - a task has one claim at a time, so a second `runSoon` on a claimed task fails;
 * - `attempts` counts claims, and a task that returns a new `runAt` goes back to `idle` with
 *   `attempts` reset to 0 (the mechanism behind the `workflow-immediate-resume` spin);
 * - an expired claim makes the task `idle` again with `attempts` kept, which is how an
 *   interrupted run is recognised on the next claim;
 * - `fetch` is a search, so it can be made to return a stale view of the tasks.
 */

export type FakeTask = Pick<
  ConcreteTaskInstance,
  | 'id'
  | 'taskType'
  | 'params'
  | 'state'
  | 'status'
  | 'attempts'
  | 'runAt'
  | 'scheduledAt'
  | 'startedAt'
  | 'scope'
  | 'priority'
> & {
  /** Node currently holding the claim, if any. */
  claimedBy?: string;
  /** Identifies one claim, so a zombie runner cannot settle a task that was reclaimed. */
  claimToken?: number;
};

/** What a task runner may return to Task Manager. */
export interface FakeTaskRunResult {
  runAt?: Date;
  state?: Record<string, unknown>;
  priority?: number;
  shouldDeleteTask?: boolean;
}

type QueryClause = Record<string, unknown>;

const taskFieldValue = (task: FakeTask, field: string): unknown => {
  switch (field) {
    case 'task.status':
      return task.status;
    case 'task.taskType':
      return task.taskType;
    case 'task.scope':
      return task.scope ?? [];
    default:
      throw new Error(`FakeTaskManager does not support querying "${field}"`);
  }
};

const matchesValue = (actual: unknown, expected: unknown): boolean =>
  Array.isArray(actual) ? actual.includes(expected) : actual === expected;

const asArray = (value: unknown): QueryClause[] => {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]) as QueryClause[];
};

const matchesClause = (task: FakeTask, clause: QueryClause): boolean => {
  if (clause.term) {
    return Object.entries(clause.term as Record<string, unknown>).every(([field, value]) =>
      matchesValue(taskFieldValue(task, field), value)
    );
  }
  if (clause.terms) {
    return Object.entries(clause.terms as Record<string, unknown[]>).every(([field, values]) =>
      values.some((value) => matchesValue(taskFieldValue(task, field), value))
    );
  }
  if (clause.bool) {
    return matchesBool(task, clause.bool as QueryClause);
  }
  if (clause.match_all) {
    return true;
  }
  throw new Error(`FakeTaskManager does not support query clause ${JSON.stringify(clause)}`);
};

const matchesBool = (task: FakeTask, bool: QueryClause): boolean =>
  [...asArray(bool.must), ...asArray(bool.filter)].every((clause) => matchesClause(task, clause)) &&
  asArray(bool.must_not).every((clause) => !matchesClause(task, clause));

const toConcrete = (task: FakeTask): ConcreteTaskInstance =>
  ({ ...task, params: { ...task.params }, state: { ...task.state } }) as ConcreteTaskInstance;

export class FakeTaskManager {
  private readonly tasks = new Map<string, FakeTask>();
  private searchView: Map<string, FakeTask> | undefined;
  private nextClaimToken = 1;

  /** Task Manager's start contract, as the engine consumes it. */
  public readonly contract = {
    schedule: async (taskInstance: TaskInstanceWithDeprecatedFields) =>
      toConcrete(this.insert(taskInstance)),
    bulkSchedule: async (taskInstances: TaskInstanceWithDeprecatedFields[]) =>
      taskInstances.map((taskInstance) => toConcrete(this.insert(taskInstance))),
    ensureScheduled: async (taskInstance: TaskInstanceWithDeprecatedFields) => {
      const existing = taskInstance.id ? this.tasks.get(taskInstance.id) : undefined;
      return toConcrete(existing ?? this.insert(taskInstance));
    },
    get: async (id: string) => toConcrete(this.getOrThrow(id)),
    bulkGet: async (ids: string[]) =>
      ids.map((id) => {
        const task = this.tasks.get(id);
        return task
          ? { tag: 'ok' as const, value: toConcrete(task) }
          : {
              tag: 'err' as const,
              error: {
                type: 'task',
                id,
                error: { statusCode: 404, error: 'Not Found', message: `Task ${id} not found` },
              },
            };
      }),
    fetch: async ({ query, size }: { query?: QueryClause; size?: number } = {}) => {
      const view = this.searchView ?? this.tasks;
      const docs = [...view.values()]
        .filter((task) => !query || matchesClause(task, query))
        .slice(0, size ?? 100)
        .map(toConcrete);
      return { docs, versionMap: new Map<string, unknown>() };
    },
    runSoon: async (id: string) => {
      const task = this.getOrThrow(id);
      if (task.status === TaskStatus.Running || task.status === TaskStatus.Claiming) {
        throw new TaskAlreadyRunningError(id);
      }
      task.runAt = new Date();
      return { id };
    },
    removeIfExists: async (id: string) => {
      this.tasks.delete(id);
    },
    bulkRemove: async (ids: string[]) => {
      ids.forEach((id) => this.tasks.delete(id));
      return { statuses: ids.map((id) => ({ id, type: 'task', success: true })) };
    },
  };

  /** Casts the contract once so callers can hand it to code typed against the real thing. */
  public asTaskManagerStart(): TaskManagerStartContract {
    return this.contract as unknown as TaskManagerStartContract;
  }

  public getTask(id: string): FakeTask | undefined {
    return this.tasks.get(id);
  }

  public allTasks(): FakeTask[] {
    return [...this.tasks.values()];
  }

  public tasksWithScope(scope: string): FakeTask[] {
    return this.allTasks().filter((task) => task.scope?.includes(scope));
  }

  public idleTaskIds(): string[] {
    return this.allTasks()
      .filter((task) => task.status === TaskStatus.Idle)
      .map((task) => task.id);
  }

  /** Freezes what `fetch` returns, as an index that has not refreshed since this call. */
  public freezeSearchView(): void {
    this.searchView = new Map([...this.tasks].map(([id, task]) => [id, { ...task }]));
  }

  public unfreezeSearchView(): void {
    this.searchView = undefined;
  }

  /** Claims an idle task for `nodeId`; the claim counts as an attempt. */
  public claim(id: string, nodeId: string): { task: FakeTask; claimToken: number } {
    const task = this.getOrThrow(id);
    if (task.status !== TaskStatus.Idle) {
      throw new Error(`Task ${id} cannot be claimed: it is ${task.status}`);
    }
    const claimToken = this.nextClaimToken++;
    task.status = TaskStatus.Running;
    task.attempts += 1;
    task.startedAt = new Date();
    task.claimedBy = nodeId;
    task.claimToken = claimToken;
    return { task, claimToken };
  }

  /** Applies a runner's return value. A claim that was already lost settles nothing. */
  public settleSuccess(id: string, claimToken: number, result: FakeTaskRunResult | void): void {
    const task = this.tasks.get(id);
    if (!task || task.claimToken !== claimToken) return;
    if (result && result.runAt && !result.shouldDeleteTask) {
      // A returned runAt reschedules the task and resets its attempts.
      task.status = TaskStatus.Idle;
      task.attempts = 0;
      task.runAt = result.runAt;
      task.state = result.state ?? {};
      if (result.priority !== undefined) task.priority = result.priority;
      this.release(task);
      return;
    }
    this.tasks.delete(id);
  }

  /** Retries a failed run until `maxAttempts`, then parks the task as failed. */
  public settleFailure(
    id: string,
    claimToken: number,
    { maxAttempts, unrecoverable }: { maxAttempts: number; unrecoverable: boolean }
  ): void {
    const task = this.tasks.get(id);
    if (!task || task.claimToken !== claimToken) return;
    task.status =
      unrecoverable || task.attempts >= maxAttempts ? TaskStatus.Failed : TaskStatus.Idle;
    task.runAt = new Date();
    this.release(task);
  }

  /**
   * The claim timed out, as when its node died: the task is idle again with its attempts kept,
   * and whatever the old runner returns later is ignored.
   */
  public expireClaim(id: string): void {
    const task = this.getOrThrow(id);
    if (task.status !== TaskStatus.Running) return;
    task.status = TaskStatus.Idle;
    task.runAt = new Date();
    this.release(task);
  }

  public expireClaimsOfNode(nodeId: string): string[] {
    const expired = this.allTasks()
      .filter((task) => task.status === TaskStatus.Running && task.claimedBy === nodeId)
      .map((task) => task.id);
    expired.forEach((id) => this.expireClaim(id));
    return expired;
  }

  private release(task: FakeTask): void {
    task.claimedBy = undefined;
    task.claimToken = undefined;
  }

  private insert(taskInstance: TaskInstanceWithDeprecatedFields): FakeTask {
    const id = taskInstance.id ?? `fake-task-${this.tasks.size + 1}`;
    if (this.tasks.has(id)) {
      throw SavedObjectsErrorHelpers.createConflictError('task', id);
    }
    const now = new Date();
    const task: FakeTask = {
      id,
      taskType: taskInstance.taskType,
      params: (taskInstance.params ?? {}) as FakeTask['params'],
      state: (taskInstance.state ?? {}) as FakeTask['state'],
      status: TaskStatus.Idle,
      attempts: 0,
      runAt: taskInstance.runAt ?? now,
      scheduledAt: now,
      startedAt: null,
      scope: taskInstance.scope,
      priority: taskInstance.priority,
    };
    this.tasks.set(id, task);
    return task;
  }

  private getOrThrow(id: string): FakeTask {
    const task = this.tasks.get(id);
    if (!task) {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);
    }
    return task;
  }
}
