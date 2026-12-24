/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toRecords } from '../queries/run_esql_query';
import type { EsqlTable } from '../queries/run_esql_query';
import { medianOf } from '../../../utils/stats_utils';
import type { SeriesBucket, SeriesDigest, SeriesLevel } from '../types';

const DATE_TYPES = new Set(['date', 'date_nanos']);
const NUMERIC_TYPES = new Set(['long', 'integer', 'double', 'unsigned_long']);

const toLevel = (counts: readonly number[]): SeriesLevel | undefined =>
  counts.length === 0
    ? undefined
    : {
        buckets: counts.length,
        lowest: Math.min(...counts),
        highest: Math.max(...counts),
        median: medianOf(counts),
      };

/**
 * The digest and the buckets of a series result, computed from every bucket: total, peak, the
 * first and last bucket with a match and, given a split, the level of the buckets before it and
 * of the buckets from it on. A rise is `after.highest` above `before.highest`; `peak` may sit in
 * either part.
 * Buckets come newest first. A result is a series when it has a date column (the bucket) and a
 * number column (the matches); anything else has no digest.
 */
export const toSeriesDigest = (
  table: EsqlTable,
  splitAt?: string
): { digest: SeriesDigest; buckets: SeriesBucket[] } | undefined => {
  const columns = table.columns ?? [];
  const period = columns.find(({ type }) => type !== undefined && DATE_TYPES.has(type))?.name;
  const matches = columns.find(({ type }) => type !== undefined && NUMERIC_TYPES.has(type))?.name;
  if (period === undefined || matches === undefined) return undefined;

  const inTimeOrder = toRecords(table)
    .flatMap((record) => {
      const [bucket, count] = [record[period], record[matches]];
      return typeof bucket === 'string' && typeof count === 'number'
        ? [{ period: bucket, matches: count }]
        : [];
    })
    .sort((a, b) => Date.parse(a.period) - Date.parse(b.period));
  if (inTimeOrder.length === 0) return undefined;

  const withMatches = inTimeOrder.filter(({ matches: count }) => count > 0);
  const peak = inTimeOrder.reduce((best, bucket) =>
    bucket.matches > best.matches ? bucket : best
  );
  const splitMs = splitAt === undefined ? undefined : Date.parse(splitAt);
  const levelOf = (isBefore: boolean): SeriesLevel | undefined =>
    splitMs === undefined
      ? undefined
      : toLevel(
          inTimeOrder
            .filter(({ period: bucket }) => Date.parse(bucket) < splitMs === isBefore)
            .map(({ matches: count }) => count)
        );
  const before = levelOf(true);
  const after = levelOf(false);
  const digest: SeriesDigest = {
    buckets: inTimeOrder.length,
    total: inTimeOrder.reduce((sum, { matches: count }) => sum + count, 0),
    peak,
    ...(withMatches.length > 0
      ? {
          first_non_zero: withMatches[0].period,
          last_non_zero: withMatches[withMatches.length - 1].period,
        }
      : {}),
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  };
  return { digest, buckets: [...inTimeOrder].reverse() };
};
