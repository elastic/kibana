/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { DatedSliIndexRounding } from '../../../common/constants';
import { getLegacySliRounding } from '../../../common/constants';
import type { RetryOptions } from '../../utils/retry';
import { retryTransientEsErrors } from '../../utils/retry';
import { isAbortError } from '../../utils/with_deadline';
import { parseDatedSliIndex, SLI_INDEX_PATTERNS } from '../tasks/sli_indices/sli_indices';

const DAY_MS = 24 * 60 * 60 * 1000;
const VOLUME_WINDOW_DAYS = 7;

// A shard of ~50 GB holds ~390M SLI documents of ~130 bytes: a monthly index fits ~12M documents per day
// and a weekly one ~55M. The thresholds keep a 2x headroom because the rounding is chosen once.
const MAX_DOCS_PER_DAY_MONTHLY = 6_000_000;
const MAX_DOCS_PER_DAY_WEEKLY = 27_000_000;

interface Dependencies {
  esClient: ElasticsearchClient;
  logger: Logger;
  now: Date;
  signal?: AbortSignal;
  // Retries transient Elasticsearch errors: the default rounding is measured once and never again.
  retryOptions?: RetryOptions;
}

export interface SliVolume {
  hasDatedIndices: boolean;
  docsPerDay: number | undefined;
}

/** Returns the largest rounding whose indices stay within a shard for the documents written per day. */
export const chooseDefaultRounding = (docsPerDay: number): DatedSliIndexRounding => {
  if (docsPerDay < MAX_DOCS_PER_DAY_MONTHLY) {
    return 'M';
  }
  return docsPerDay < MAX_DOCS_PER_DAY_WEEKLY ? 'w' : 'd';
};

const getPeriodEnd = (start: Date, rounding: DatedSliIndexRounding): number => {
  if (rounding === 'M') {
    return Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
  }
  return start.getTime() + (rounding === 'w' ? 7 : 1) * DAY_MS;
};

const overlapDays = (from: number, to: number, windowFrom: number, windowTo: number): number =>
  Math.max(0, Math.min(to, windowTo) - Math.max(from, windowFrom)) / DAY_MS;

// Keeping the legacy rounding until the cutover is safe whether or not dated indices exist.
const handleReadError = (err: Error, logger: Logger, signal?: AbortSignal): SliVolume => {
  if (signal?.aborted && isAbortError(err)) {
    throw err;
  }
  logger.warn(
    `Cannot measure the SLI data volume, assuming dated SLI indices exist: ${err.message}`
  );
  return { hasDatedIndices: true, docsPerDay: undefined };
};

const withRetry = <T>(
  esCall: () => Promise<T>,
  { logger, signal, retryOptions }: Pick<Dependencies, 'logger' | 'signal' | 'retryOptions'>
): Promise<T> =>
  retryOptions ? retryTransientEsErrors(esCall, { logger, retryOptions, signal }) : esCall();

const hasClosedDatedIndex = async ({
  esClient,
  logger,
  signal,
  retryOptions,
}: Dependencies): Promise<boolean> => {
  const response = await withRetry(
    () =>
      esClient.indices.resolveIndex(
        {
          name: [...SLI_INDEX_PATTERNS],
          expand_wildcards: ['open', 'closed', 'hidden'],
          filter_path: ['indices.name'],
        },
        { signal }
      ),
    { logger, signal, retryOptions }
  );
  return (response?.indices ?? []).some(({ name }) => parseDatedSliIndex(name) !== undefined);
};

/** Measures the documents written per day over the latest 7 complete UTC days across every dated SLI index. */
export const measureSliVolume = async (dependencies: Dependencies): Promise<SliVolume> => {
  const { esClient, logger, now, signal, retryOptions } = dependencies;
  let response: Awaited<ReturnType<ElasticsearchClient['indices']['stats']>>;
  try {
    response = await withRetry(
      () =>
        esClient.indices.stats(
          {
            index: [...SLI_INDEX_PATTERNS],
            metric: 'docs',
            expand_wildcards: ['open', 'hidden'],
            filter_path: ['_shards.failed', 'indices.*.primaries.docs.count', 'indices.*.health'],
          },
          { signal }
        ),
      { logger, signal, retryOptions }
    );
  } catch (err) {
    return handleReadError(err, logger, signal);
  }

  const datedIndices = Object.entries(response.indices ?? {}).flatMap(([index, stats]) => {
    const parsed = parseDatedSliIndex(index);
    return parsed ? [{ ...parsed, stats }] : [];
  });
  if (datedIndices.length === 0) {
    // The stats only cover open indices: a closed dated index must not be taken for a missing one.
    try {
      return {
        hasDatedIndices: await hasClosedDatedIndex(dependencies),
        docsPerDay: undefined,
      };
    } catch (err) {
      return handleReadError(err, logger, signal);
    }
  }

  // Failed shards and red indices leave documents out of the counts.
  const failedShards = response._shards?.failed ?? 0;
  if (failedShards > 0 || datedIndices.some(({ stats }) => stats.health === 'red')) {
    logger.warn('Cannot measure the SLI data volume: some SLI index shards are unavailable');
    return { hasDatedIndices: true, docsPerDay: undefined };
  }

  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const windowFrom = today - VOLUME_WINDOW_DAYS * DAY_MS;
  const documents = datedIndices.reduce((sum, { version, start, stats }) => {
    const from = start.getTime();
    // Before the rounding schedule exists, each index has its version's legacy rounding.
    const to = getPeriodEnd(start, getLegacySliRounding(version));
    // The count includes the documents written today: spread it up to now, not to the start of today.
    const elapsedDays = Math.max(1, overlapDays(from, to, from, now.getTime()));
    const docsPerDay = (stats.primaries?.docs?.count ?? 0) / elapsedDays;
    return sum + docsPerDay * overlapDays(from, to, windowFrom, today);
  }, 0);

  return { hasDatedIndices: true, docsPerDay: documents / VOLUME_WINDOW_DAYS };
};
