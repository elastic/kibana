/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { describeError } from '../../lib/helpers/errors';
import { BROWSER_SESSIONS_PLATFORM } from './sessions_platforms';
import { getSessionsTask } from './sessions_status';
import type { SessionsTaskState } from './sessions_task';

/**
 * How far the browser session summaries reach, in milliseconds since the epoch. `null` when there
 * are none, when they belong to another version, or when Task Manager can't tell, so that readers
 * use the events instead.
 */
export const getSummarizedUntil = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger
): Promise<number | null> => {
  if (!taskManager) {
    return null;
  }
  try {
    const task = await getSessionsTask(taskManager, BROWSER_SESSIONS_PLATFORM);
    const state: SessionsTaskState | undefined = task?.state;
    // A checkpoint of another version is for summaries that the next run rebuilds.
    if (!state?.checkpoint || state.version !== BROWSER_SESSIONS_PLATFORM.version) {
      return null;
    }
    const summarizedUntil = Date.parse(state.checkpoint);
    return Number.isNaN(summarizedUntil) ? null : summarizedUntil;
  } catch (error) {
    logger.warn(`Could not read how far the session summaries reach: ${describeError(error)}`);
    return null;
  }
};
