/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { SESSIONS_RETENTION_TASK_ID } from '../../../common/sessions';
import { SESSIONS_PLATFORMS } from './sessions_platforms';
import { getSessionsTask } from './sessions_status';

/**
 * Turns sessions off: every summaries task, the rollups' included, and the retention task stop
 * running, keeping their state, their API keys and the summaries built so far. Enabling again
 * replaces the keys and carries on from the checkpoints. Resolves to false when no task that
 * builds summaries was ever set up.
 */
export const disableSessions = async ({
  taskManager,
  request,
}: {
  taskManager: TaskManagerStartContract;
  request: KibanaRequest;
}): Promise<boolean> => {
  const producers = SESSIONS_PLATFORMS.flatMap((platform) => [platform, ...platform.rollups]);
  const [retention, ...tasks] = await Promise.all([
    getSessionsTask(taskManager, { taskId: SESSIONS_RETENTION_TASK_ID }),
    ...producers.map((producer) => getSessionsTask(taskManager, producer)),
  ]);
  // Any task that builds summaries says sessions were set up, even one a failed set up left alone;
  // the retention task only deletes what they built.
  if (tasks.every((task) => task === undefined)) {
    return false;
  }
  const installed = [...tasks, retention].filter((task) => task !== undefined);
  const enabledIds = installed.filter(({ enabled }) => enabled !== false).map(({ id }) => id);
  if (enabledIds.length === 0) {
    return true;
  }
  // Task Manager only updates a task with an API key given a request; it keeps the key.
  const {
    errors: [failure],
  } = await taskManager.bulkDisable(enabledIds, false, { request });
  if (failure) {
    throw new Error(`Could not turn the summaries task off: ${JSON.stringify(failure.error)}`);
  }
  return true;
};
