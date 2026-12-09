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

/**
 * How far the session summaries reach, for a view that can read the events instead. `null` when
 * remote clusters are searched: the reach is of this cluster's summaries task alone, and each
 * remote cluster has its own progress and retention, so a combined summaries query would count
 * only what every cluster happens to hold. The events are read from every cluster.
 */
export const getSummariesReachFor = async ({
  indices,
  getSessionsServices,
  logger,
}: {
  indices: DigitalExperienceIndices;
  getSessionsServices: () => Promise<{ taskManager: TaskManagerStartContract | undefined }>;
  logger: Logger;
}): Promise<SummariesReach | null> => {
  if (indices.remoteClusters.length > 0) {
    return null;
  }
  const { taskManager } = await getSessionsServices();
  return getSummariesReach(taskManager, logger);
};
