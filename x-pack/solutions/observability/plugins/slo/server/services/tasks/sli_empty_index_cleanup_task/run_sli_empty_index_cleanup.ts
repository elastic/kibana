/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { SLO_TRANSFORM_PATTERN } from '../../../../common/constants';
import { isAbortError } from '../../../utils/with_deadline';
import { deleteSliIndices } from '../sli_indices/delete_sli_indices';
import { SLI_INDEX_PATTERNS } from '../sli_indices/sli_indices';
import { planSliEmptyIndexCleanup } from './plan_sli_empty_index_cleanup';

// Maximum `size` accepted by the get transforms API. The API also caps `from + size` at 10,000: above
// 10,000 SLO transforms the listing fails, so the old base indices are kept.
const TRANSFORMS_PAGE_SIZE = 1_000;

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
      `Skipping the empty SLI index cleanup: the stats of ${shards.failed} shards could not be read`
    );
    return;
  }

  const docsCountByIndex = new Map<string, number>();
  for (const [index, { primaries, health }] of Object.entries(indices)) {
    // A red index leaves the documents of its unassigned primary shards out of its count.
    const docsCount = primaries?.docs?.count;
    if (health !== 'red' && typeof docsCount === 'number') {
      docsCountByIndex.set(index, docsCount);
    }
  }

  const { emptyDated, emptyOldBaseCandidates } = planSliEmptyIndexCleanup({
    docsCountByIndex,
    now,
  });

  const transformDestIndices =
    emptyOldBaseCandidates.length > 0
      ? await fetchTransformDestIndices({ esClient, logger, signal })
      : undefined;
  // When the transform destinations are unknown, every old base index is kept.
  const emptyOldBase = transformDestIndices
    ? emptyOldBaseCandidates.filter((index) => !transformDestIndices.has(index))
    : [];

  const toDelete = [...emptyDated, ...emptyOldBase];
  if (toDelete.length === 0) {
    logger.debug('No empty SLI index to delete');
    return;
  }

  logger.info(
    `Deleting ${toDelete.length} empty SLI indices (dated: ${emptyDated.length}, old base: ${emptyOldBase.length})`
  );

  await deleteSliIndices({ esClient, logger, signal, indices: toDelete });
};

// Returns the destination indices of the SLO transforms, or undefined when they cannot all be listed.
const fetchTransformDestIndices = async ({
  esClient,
  logger,
  signal,
}: Pick<Dependencies, 'esClient' | 'logger' | 'signal'>): Promise<Set<string> | undefined> => {
  try {
    const destIndices = new Set<string>();
    let listed = 0;
    let total = 0;
    do {
      const { count, transforms = [] } = await esClient.transform.getTransform(
        {
          transform_id: SLO_TRANSFORM_PATTERN,
          from: listed,
          size: TRANSFORMS_PAGE_SIZE,
          allow_no_match: true,
          // Only the destination indices are read: skip the multi-KB transform configs.
          filter_path: 'count,transforms.dest.index',
        },
        { signal }
      );
      // Transforms created or deleted between pages shift the pages, so one could be missed.
      if (listed > 0 && count !== total) {
        logger.warn('SLO transforms changed while listing them, keeping old SLI base indices');
        return undefined;
      }
      total = count;
      if (transforms.length === 0) {
        break;
      }
      for (const { dest } of transforms) {
        if (dest.index) {
          destIndices.add(dest.index);
        }
      }
      listed += transforms.length;
    } while (listed < total);

    if (listed < total) {
      logger.warn(`Listed ${listed} of ${total} SLO transforms, keeping old SLI base indices`);
      return undefined;
    }
    return destIndices;
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    logger.warn(`Failed to list SLO transforms, keeping old SLI base indices: ${error.message}`);
    return undefined;
  }
};
