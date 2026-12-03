/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { deleteSliIndices } from '../sli_indices/delete_sli_indices';
import { isDatedSliIndexEndedBefore, SLI_INDEX_PATTERNS } from '../sli_indices/sli_indices';

// Longest SLO time window and transform backfill (90 days), plus one day: no transform writes to
// a dated index older than this.
const SLI_MAX_LOOKBACK_DAYS = 91;

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  now: Date;
}

export const runSliEmptyIndexCleanup = async ({
  esClient,
  logger,
  signal,
  now,
}: Dependencies): Promise<void> => {
  const { _shards: shards, indices = {} } = await esClient.indices.stats(
    {
      index: [...SLI_INDEX_PATTERNS],
      metric: 'docs',
      // Closed indices are left out: they make the stats request fail, and with
      // forbid_closed_indices: false they report no document even when they hold some.
      expand_wildcards: ['open', 'hidden'],
      filter_path: ['_shards.failed', 'indices.*.primaries.docs.count', 'indices.*.health'],
    },
    { signal }
  );

  // The stats request succeeds when shards fail, leaving their documents out of the counts.
  if (shards?.failed) {
    logger.warn(
      `Skipping the empty SLI index cleanup: the shard stats could not all be read (failed shards: ${shards.failed})`
    );
    return;
  }

  const toDelete = Object.entries(indices)
    .filter(
      ([index, { primaries, health }]) =>
        // Only green and yellow guarantee every primary shard is assigned: a red index leaves the
        // documents of its unassigned primaries out of its count.
        (health === 'green' || health === 'yellow') &&
        primaries?.docs?.count === 0 &&
        isDatedSliIndexEndedBefore(index, now, SLI_MAX_LOOKBACK_DAYS)
    )
    .map(([index]) => index);
  if (toDelete.length === 0) {
    logger.debug('No empty SLI index to delete');
    return;
  }

  logger.info(`Deleting empty dated SLI indices (count: ${toDelete.length})`);

  await deleteSliIndices({ esClient, logger, signal, indices: toDelete });
};
