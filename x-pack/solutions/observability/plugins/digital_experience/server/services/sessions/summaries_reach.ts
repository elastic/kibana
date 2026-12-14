/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  sessionsLagThresholdSeconds,
  sessionsSummarizedFrom,
  sessionsSummariesFrom,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import {
  BROWSER_SESSIONS_PLATFORM,
  MOBILE_SESSIONS_PLATFORM,
  sessionsWaitSecondsOf,
  type SessionsPlatform,
} from './sessions_platforms';
import { getSessionsTask } from './sessions_status';
import type { SessionsTaskState } from './sessions_task';

/** How far a platform's session summaries reach, and how far behind now they may normally be. */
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
  /**
   * Where the summaries really start, with no floor at the lookback: the later of where the task
   * began summarizing and the oldest week kept. `null` for a task whose state doesn't say.
   */
  summarizedFrom: number | null;
}

/**
 * How far a platform's session summaries reach, the browser's by default. `null` when there are none, when they belong to
 * another version, or when Task Manager can't tell, so that readers use the events instead.
 */
export const getSummariesReach = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger,
  platform: SessionsPlatform = BROWSER_SESSIONS_PLATFORM
): Promise<SummariesReach | null> => {
  if (!taskManager) {
    return null;
  }
  try {
    const task = await getSessionsTask(taskManager, platform);
    const state: SessionsTaskState | undefined = task?.state;
    // A checkpoint of another version is for summaries that the next run rebuilds.
    if (!state?.checkpoint || state.version !== platform.version) {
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
    // A task from before the state held this has no start to go by.
    const summarizedFrom = Date.parse(state.summarizedFrom ?? '');
    return {
      until,
      // The ingest watermark may leave the summaries a little further behind.
      lagThresholdMs:
        sessionsLagThresholdSeconds(task?.schedule?.interval, sessionsWaitSecondsOf(platform)) *
        1000,
      // The task never summarizes further back than the lookback, whatever weeks it still has.
      from: sessionsSummariesFrom(oldestWeek),
      summarizedFrom: Number.isNaN(summarizedFrom)
        ? null
        : sessionsSummarizedFrom(oldestWeek, summarizedFrom),
    };
  } catch (error) {
    logger.warn(`Could not read how far the session summaries reach: ${describeError(error)}`);
    return null;
  }
};

/**
 * Where the mobile summaries hold every session from, for comparing the period up to `end` with the
 * one before it; null without them, or while they lag behind `end` by more than their threshold:
 * the current period would then miss sessions the previous one has, and read as a drop.
 */
export const getMobileComparisonFrom = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger,
  end: number,
  {
    remoteClusters,
    isCrossProjectSearch,
  }: Pick<DigitalExperienceIndices, 'remoteClusters' | 'isCrossProjectSearch'>
): Promise<number | null> => {
  // The task's reach says nothing of a remote cluster's summaries, which have their own progress
  // and retention: a delta against sessions they may lack would look like growth.
  if (remoteClusters.length > 0 || isCrossProjectSearch) {
    return null;
  }
  const reach = await getSummariesReach(taskManager, logger, MOBILE_SESSIONS_PLATFORM);
  return reach && end - reach.until <= reach.lagThresholdMs
    ? (reach.summarizedFrom ?? reach.from)
    : null;
};
