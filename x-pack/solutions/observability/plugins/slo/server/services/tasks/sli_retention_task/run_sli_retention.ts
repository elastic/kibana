/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { deleteSliIndices } from '../sli_indices/delete_sli_indices';
import { SLI_INDICES_BY_MAJOR_VERSION } from '../sli_indices/sli_indices';
import { planSliRetention } from './plan_sli_retention';

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  now: Date;
  periodDays: number;
}

export const runSliRetention = async ({
  esClient,
  logger,
  signal,
  now,
  periodDays,
}: Dependencies): Promise<void> => {
  const { indices } = await esClient.indices.resolveIndex(
    {
      name: [...SLI_INDICES_BY_MAJOR_VERSION.values()].map(({ indexPattern }) => indexPattern),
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

  await deleteSliIndices({
    esClient,
    logger,
    signal,
    indices: toDelete,
    kind: 'aged-out',
    taskName: 'SLI retention',
  });
};
