/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { SESSIONS_SYNC_DELAY_SECONDS } from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { BROWSER_SESSIONS_PLATFORM } from './sessions_platforms';
import { getSessionsTask } from './sessions_status';
import type { SessionsTaskState } from './sessions_task';

/**
 * The least time between a run and the next one asked for, and the least the summaries must be
 * behind what a run could reach (the sync delay before now) for one to be worth it. It bounds how
 * often viewers waiting for sessions make the task run, however many of them there are.
 */
export const RUN_SOON_MIN_GAP_MS = 10_000;

/**
 * Runs a platform's summaries task now instead of at its next interval, for a user who is waiting
 * for sessions to show up. Resolves to whether it did: not when sessions are off or still being
 * built (which runs again by itself), when the task ran a moment ago, when nothing new is old
 * enough to summarize (once there are sessions), or when it is running. The task runs with the access of whoever enabled
 * sessions, as it does on its interval, so asking only decides when, never what it reads.
 */
export const runSessionsSoon = async ({
  taskManager,
  logger,
  now = Date.now(),
}: {
  taskManager: TaskManagerStartContract;
  logger: Logger;
  now?: number;
}): Promise<boolean> => {
  const platform = BROWSER_SESSIONS_PLATFORM;
  const task = await getSessionsTask(taskManager, platform);
  const state: SessionsTaskState | undefined = task?.state;
  if (
    !task ||
    task.enabled === false ||
    !state?.checkpoint ||
    state.version !== platform.version ||
    state.caughtUp !== true
  ) {
    return false;
  }
  const lastRunAt = state.lastRunAt ? Date.parse(state.lastRunAt) : NaN;
  if (now - lastRunAt < RUN_SOON_MIN_GAP_MS) {
    return false;
  }
  // Before the first session, a run summarizes the events inside the sync delay too, so there is
  // always something it could reach; after it, only what has aged past the delay since the last.
  const reach = now - SESSIONS_SYNC_DELAY_SECONDS * 1000;
  if (state.lastWriteAt != null && reach - Date.parse(state.checkpoint) < RUN_SOON_MIN_GAP_MS) {
    return false;
  }
  try {
    await taskManager.runSoon(task.id);
    return true;
  } catch (error) {
    // Running already is the usual one, and as good as having run it.
    logger.debug(`Could not run the ${platform.name} sessions task now: ${describeError(error)}`);
    return false;
  }
};
