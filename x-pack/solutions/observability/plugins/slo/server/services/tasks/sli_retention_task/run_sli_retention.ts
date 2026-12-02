/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chunk } from 'lodash';
import { SLI_DESTINATION_INDEX_PATTERN } from '../../../../common/constants';
import { isAbortError } from '../../../utils/with_deadline';
import { planSliRetention } from './plan_sli_retention';

const DELETE_CHUNK_SIZE = 50;

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  now: Date;
  periodDays: number;
}

/** Deletes the aged-out dated SLI indices, and returns the deleted index names. */
export const runSliRetention = async ({
  esClient,
  logger,
  signal,
  now,
  periodDays,
}: Dependencies): Promise<string[]> => {
  const catIndices = await esClient.cat.indices(
    {
      index: SLI_DESTINATION_INDEX_PATTERN,
      expand_wildcards: 'all',
      h: 'index',
      format: 'json',
    },
    { signal }
  );
  const indices = catIndices.flatMap(({ index }) => (index ? [index] : []));

  const toDelete = planSliRetention({ indices, now, periodDays });
  if (toDelete.length === 0) {
    logger.debug('No aged-out SLI index to delete');
    return [];
  }

  logger.info(
    `Deleting ${toDelete.length} SLI indices older than the ${periodDays}-day retention period`
  );

  const deleted: string[] = [];
  try {
    for (const names of chunk(toDelete, DELETE_CHUNK_SIZE)) {
      signal.throwIfAborted();
      await esClient.indices.delete({ index: names, ignore_unavailable: true }, { signal });
      deleted.push(...names);
      logger.info(`Deleted aged-out SLI indices: [${names.join(', ')}]`);
    }
  } catch (error) {
    if (!isAbortError(error)) {
      throw error;
    }
    logger.debug(`SLI retention aborted after deleting ${deleted.length} indices`);
  }

  return deleted;
};
