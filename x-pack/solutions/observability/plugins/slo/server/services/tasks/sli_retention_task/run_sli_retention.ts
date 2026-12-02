/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chunk } from 'lodash';
import { isAbortError } from '../../../utils/with_deadline';
import { DATED_SLI_INDICES_BY_MAJOR_VERSION, planSliRetention } from './plan_sli_retention';

const DELETE_CHUNK_SIZE = 50;

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  now: Date;
  periodDays: number;
}

/** Deletes the aged-out dated SLI indices of every supported resources major version. */
export const runSliRetention = async ({
  esClient,
  logger,
  signal,
  now,
  periodDays,
}: Dependencies): Promise<void> => {
  const { indices } = await esClient.indices.resolveIndex(
    {
      name: [...DATED_SLI_INDICES_BY_MAJOR_VERSION.values()].map(
        ({ indexPattern }) => indexPattern
      ),
      expand_wildcards: 'all',
    },
    { signal }
  );

  const toDelete = planSliRetention({ indices: indices.map(({ name }) => name), now, periodDays });
  if (toDelete.length === 0) {
    logger.debug('No aged-out SLI index to delete');
    return;
  }

  logger.info(
    `Deleting ${toDelete.length} SLI indices older than the ${periodDays}-day retention period`
  );

  for (const names of chunk(toDelete, DELETE_CHUNK_SIZE)) {
    signal.throwIfAborted();
    try {
      await esClient.indices.delete({ index: names, ignore_unavailable: true }, { signal });
    } catch (error) {
      // Aborting the request does not cancel the deletion on the Elasticsearch side.
      if (isAbortError(error)) {
        logger.warn(
          `SLI retention aborted while deleting [${names.join(', ')}]: these indices may be deleted`
        );
      }
      throw error;
    }
    logger.info(`Deleted aged-out SLI indices: [${names.join(', ')}]`);
  }
};
