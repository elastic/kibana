/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  sessionsLagThresholdSeconds,
  sessionsSummarizedFrom,
  sessionsSummariesFrom,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { retainedSummaries } from './summaries_cover';
import { getRemoteSummariesSpan, withRemoteSummaries } from './remote_summaries_span';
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

/** A stale checkpoint would make the current period look like a drop. */
export const comparisonFrom = (reach: SummariesReach | null, end: number): number | null =>
  reach && end - reach.until <= reach.lagThresholdMs ? (reach.summarizedFrom ?? reach.from) : null;

/** Where the mobile summaries hold every session from, for a comparison and for a score. */
export interface MobileSummariesCoverage {
  /** For a comparison ending at `end`; `null` when there is none to make (`comparisonFrom`). */
  comparisonFrom: number | null;
  /**
   * For a score of the current period, which needs every session from its start but not a fresh
   * checkpoint: where the summaries of every searched cluster start (`withRemoteSummaries`).
   * `null` when that can't be told, so no score.
   */
  scoredFrom: number | null;
}

/**
 * How far the mobile summaries reach for a range ending at `end`. The remotes' summaries are read
 * for the score with `esClient`; without it, no score with remote clusters.
 */
export const getMobileSummariesCoverage = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger,
  end: number,
  {
    remoteClusters,
    isCrossProjectSearch,
    mobileSessions,
  }: Pick<DigitalExperienceIndices, 'remoteClusters' | 'isCrossProjectSearch' | 'mobileSessions'>,
  esClient?: ElasticsearchClient
): Promise<MobileSummariesCoverage> => {
  // The task's reach says nothing of a remote cluster's summaries, which have their own progress
  // and retention: a delta against sessions they may lack would look like growth.
  const isRemote = remoteClusters.length > 0 || isCrossProjectSearch;
  const [reach, remote] = await Promise.all([
    getSummariesReach(taskManager, logger, MOBILE_SESSIONS_PLATFORM),
    isRemote && esClient ? getRemoteSummariesSpan(esClient, mobileSessions, logger) : undefined,
  ]);
  return {
    comparisonFrom: isRemote ? null : comparisonFrom(reach, end),
    scoredFrom:
      isRemote && !esClient
        ? null
        : (retainedSummaries(withRemoteSummaries(reach, remote))?.from ?? null),
  };
};

/** Where the mobile summaries hold every session from for a comparison ending at `end`. */
export const getMobileComparisonFrom = async (
  ...args: Parameters<typeof getMobileSummariesCoverage>
): Promise<number | null> => (await getMobileSummariesCoverage(...args)).comparisonFrom;
