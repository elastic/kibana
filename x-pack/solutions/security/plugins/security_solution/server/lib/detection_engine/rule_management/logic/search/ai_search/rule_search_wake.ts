/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { isRuleSearchSyncTaskRunning, ruleSearchSyncTaskId } from './rule_search_sync_task';

const WINDOW_MS = 200;
const RETRY_MS = 500;

export class RuleSearchWaker {
  private readonly pending = new Map<string, number>();
  private readonly retries = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly getTaskManager: () => TaskManagerStartContract | undefined,
    private readonly logger: Logger
  ) {}

  public notify(spaceId: string, changedAt = Date.now()): void {
    this.pending.set(spaceId, Math.min(changedAt, this.pending.get(spaceId) ?? changedAt));
    this.timer ??= setTimeout(() => this.flush(), WINDOW_MS);
  }

  private flush(): void {
    const wakes = [...this.pending];
    this.pending.clear();
    this.timer = undefined;
    for (const [spaceId, changedAt] of wakes) {
      this.wake(spaceId, changedAt).catch((error) => {
        this.logger.debug(
          `AI search could not wake the sync of space [${spaceId}]: ${error.message}`
        );
      });
    }
  }

  private async wake(spaceId: string, changedAt: number): Promise<void> {
    const taskManager = this.getTaskManager();
    if (!taskManager) {
      return;
    }
    const id = ruleSearchSyncTaskId(spaceId);
    const task = await taskManager.get(id).catch((error) => {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    });
    if (!task) {
      return;
    }
    if (isRuleSearchSyncTaskRunning(task)) {
      // A run that started after the change reads it. An older run counts the changes after its
      // start at its end, but a change after that count waits for the next run.
      if (!task.startedAt || task.startedAt.getTime() <= changedAt) {
        this.retry(spaceId, changedAt);
      }
      return;
    }
    // A new runSoon would put a due task behind the other overdue tasks.
    if (task.runAt.getTime() <= Date.now()) {
      return;
    }
    try {
      const { conflict } = await taskManager.runSoon(id, { requestImmediateClaim: true });
      if (conflict) {
        this.retry(spaceId, changedAt);
      }
    } catch (error) {
      if (!(error instanceof TaskAlreadyRunningError)) {
        throw error;
      }
      this.retry(spaceId, changedAt);
    }
  }

  private retry(spaceId: string, changedAt: number): void {
    if (this.retries.has(spaceId)) {
      return;
    }
    this.retries.add(spaceId);
    setTimeout(() => {
      this.retries.delete(spaceId);
      this.notify(spaceId, changedAt);
    }, RETRY_MS);
  }
}
