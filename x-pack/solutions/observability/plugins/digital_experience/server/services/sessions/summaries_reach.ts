/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { SESSIONS_LOOKBACK_DAYS, sessionsLagThresholdSeconds } from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { BROWSER_SESSIONS_PLATFORM } from './sessions_platforms';
import { getSessionsTask } from './sessions_status';
import type { SessionsTaskState } from './sessions_task';

/** How far the browser session summaries reach, and how far behind now they may normally be. */
export interface SummariesReach {
  /** Where the summaries stop, in milliseconds since the epoch. */
  until: number;
  /** How far behind now the summaries may be before they count as lagging, in milliseconds. */
  lagThresholdMs: number;
  /**
   * How many days back the summaries reach: the lookback they are built from, or the shorter
   * period retention keeps them for. A range that starts before it is left to the events.
   */
  retainedDays: number;
}

/**
 * How far the browser session summaries reach. `null` when there are none, when they belong to
 * another version, or when Task Manager can't tell, so that readers use the events instead.
 */
export const getSummariesReach = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger
): Promise<SummariesReach | null> => {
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
    const until = Date.parse(state.checkpoint);
    if (Number.isNaN(until)) {
      return null;
    }
    return {
      until,
      lagThresholdMs: sessionsLagThresholdSeconds(task?.schedule?.interval) * 1000,
      // The task never summarizes further back than the lookback, whatever retention keeps.
      retainedDays: Math.min(SESSIONS_LOOKBACK_DAYS, state.retentionDays ?? SESSIONS_LOOKBACK_DAYS),
    };
  } catch (error) {
    logger.warn(`Could not read how far the session summaries reach: ${describeError(error)}`);
    return null;
  }
};
