/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { sessionsLagThresholdSeconds, sessionsSummariesFrom } from '../../../common/sessions';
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
   * The earliest a range may start for the summaries to hold all of it, in milliseconds since the
   * epoch: the lookback they are built from, or the oldest week still kept. A range that starts
   * before it is left to the events.
   */
  from: number;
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
    // No week of this version means no summaries to read, whether none has been written yet or
    // retention has taken the last one: readers go to the events rather than to an empty index.
    const oldestWeek = Date.parse(state.summariesFrom ?? '');
    if (Number.isNaN(oldestWeek)) {
      return null;
    }
    return {
      until,
      // A wait raised for late events leaves the summaries that much further behind.
      lagThresholdMs:
        sessionsLagThresholdSeconds(task?.schedule?.interval, state.syncDelaySeconds) * 1000,
      // The task never summarizes further back than the lookback, whatever weeks it still has.
      from: sessionsSummariesFrom(oldestWeek),
    };
  } catch (error) {
    logger.warn(`Could not read how far the session summaries reach: ${describeError(error)}`);
    return null;
  }
};
