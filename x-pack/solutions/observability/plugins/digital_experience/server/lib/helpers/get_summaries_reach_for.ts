/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { DigitalExperienceIndices } from '../../../common/indices';
import { getSummariesReach, type SummariesReach } from '../../services/sessions/summaries_reach';

interface SummariesReachArgs {
  indices: DigitalExperienceIndices;
  getSessionsServices: () => Promise<{ taskManager: TaskManagerStartContract | undefined }>;
  logger: Logger;
}

const searchesOtherSummaries = ({
  remoteClusters,
  isCrossProjectSearch,
}: DigitalExperienceIndices) => remoteClusters.length > 0 || isCrossProjectSearch;

/**
 * How far this cluster's session summaries reach, for a score: remote clusters searched or not, as a
 * score needs only where the summaries start, as the mobile score's `scoredFrom` does.
 */
export const getLocalSummariesReach = async ({
  getSessionsServices,
  logger,
}: Pick<SummariesReachArgs, 'getSessionsServices' | 'logger'>): Promise<SummariesReach | null> => {
  const { taskManager } = await getSessionsServices();
  return getSummariesReach(taskManager, logger);
};

/**
 * How far the session summaries reach, for a view that can read the events instead. `null` when
 * remote clusters or, under cross-project search, other projects are searched: the reach is of
 * this cluster's summaries task alone, and each of the others has its own progress and retention,
 * so a combined summaries query would count only what every one happens to hold. The events are
 * read from all of them.
 */
export const getSummariesReachFor = async (
  args: SummariesReachArgs
): Promise<SummariesReach | null> =>
  searchesOtherSummaries(args.indices) ? null : getLocalSummariesReach(args);

/** Both reaches with one read of the task: the view's (`getSummariesReachFor`) and the score's. */
export const getSummariesReachesFor = async (
  args: SummariesReachArgs
): Promise<{ summaries: SummariesReach | null; scoredSummaries: SummariesReach | null }> => {
  const scoredSummaries = await getLocalSummariesReach(args);
  return {
    summaries: searchesOtherSummaries(args.indices) ? null : scoredSummaries,
    scoredSummaries,
  };
};
