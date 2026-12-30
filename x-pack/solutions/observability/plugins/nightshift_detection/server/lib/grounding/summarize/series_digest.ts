/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toRecords } from '../queries/run_esql_query';
import type { EsqlTable } from '../queries/run_esql_query';
import { medianOf } from '../../../utils/stats_utils';
import { HOUR_MS, MINUTE_MS } from '../../../../common/time';
import type { HistoryDigest, SeriesBucket, SeriesDigest, SeriesLevel, SinceChange } from '../types';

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
 * The buckets of a result in time order. A result is a series when it has a date column (the
 * bucket) and a number column (the matches); anything else has none.
 */
const readBuckets = (table: EsqlTable): SeriesBucket[] | undefined => {
  const columns = table.columns ?? [];
  const period = columns.find(({ type }) => type !== undefined && DATE_TYPES.has(type))?.name;
  const matches = columns.find(({ type }) => type !== undefined && NUMERIC_TYPES.has(type))?.name;
  if (period === undefined || matches === undefined) return undefined;

  return toRecords(table)
    .flatMap((record) => {
      const [bucket, count] = [record[period], record[matches]];
      return typeof bucket === 'string' && typeof count === 'number'
        ? [{ period: bucket, matches: count }]
        : [];
    })
    .sort((a, b) => Date.parse(a.period) - Date.parse(b.period));
};

/** The first and last bucket with a match, as the digests report them. */
const nonZeroSpan = (
  inTimeOrder: readonly SeriesBucket[]
): { first_non_zero?: string; last_non_zero?: string } => {
  const withMatches = inTimeOrder.filter(({ matches: count }) => count > 0);
  return withMatches.length === 0
    ? {}
    : {
        first_non_zero: withMatches[0].period,
        last_non_zero: withMatches[withMatches.length - 1].period,
      };
};

/**
 * Where the query read to: the last bucket's start plus the bucket spacing. Undefined under two
 * buckets.
 */
const windowEndOf = (inTimeOrder: readonly SeriesBucket[]): string | undefined => {
  const starts = inTimeOrder.map(({ period }) => Date.parse(period));
  const gaps = starts.slice(1).map((start, index) => start - starts[index]);
  const spacing = Math.min(...gaps.filter((gap) => gap > 0));
  return Number.isFinite(spacing)
    ? new Date(starts[starts.length - 1] + spacing).toISOString()
    : undefined;
};

// Compare with actual consecutive minutes immediately before the change, never a scaled peak.
const precedingCounts = (buckets: readonly SeriesBucket[], split: number, minutes: number) => {
  const hour = HOUR_MS / MINUTE_MS;
  const length = Math.min(minutes, hour);
  const start = split - length * MINUTE_MS;
  const comparison = buckets.filter(({ period }) => Date.parse(period) >= start);
  if (
    comparison.length !== length + minutes ||
    comparison.some(({ period }, index) => Date.parse(period) !== start + index * MINUTE_MS)
  ) {
    return {};
  }
  const total = comparison.slice(0, length).reduce((sum, bucket) => sum + bucket.matches, 0);
  const counts = minutes >= hour ? { before_per_hour: total } : { before_same_minutes: total };
  // Zero-filled buckets can precede the first source document.
  const covered = buckets.some(({ period, matches }) => matches > 0 && Date.parse(period) <= start);
  return covered ? { counts } : { unverifiedComparison: { start, counts } };
};

/**
 * The digest of a series result: total, peak, first and last bucket with a match and, given a
 * split, the level before and from it. `since_change` is the matches from the split to
 * `window_end`. A result that is not a series has no digest.
 */
export const toSeriesDigest = (
  table: EsqlTable,
  splitAt?: string
):
  | {
      digest: SeriesDigest;
      window_end?: string;
      since_change?: SinceChange;
      unverifiedComparison?: {
        start: number;
        counts: Pick<SinceChange, 'before_per_hour' | 'before_same_minutes'>;
      };
    }
  | undefined => {
  const inTimeOrder = readBuckets(table);
  if (inTimeOrder === undefined || inTimeOrder.length === 0) return undefined;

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
    ...nonZeroSpan(inTimeOrder),
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  };
  const windowEnd = windowEndOf(inTimeOrder);
  const sinceMinutes =
    windowEnd === undefined || splitMs === undefined
      ? 0
      : Math.round((Date.parse(windowEnd) - splitMs) / MINUTE_MS);
  const sinceMatches =
    splitMs === undefined
      ? 0
      : inTimeOrder
          .filter(({ period }) => Date.parse(period) >= splitMs)
          .reduce((sum, { matches: count }) => sum + count, 0);
  const comparison =
    sinceMinutes > 0 && splitMs !== undefined
      ? precedingCounts(inTimeOrder, splitMs, sinceMinutes)
      : {};
  return {
    digest,
    ...(comparison.unverifiedComparison && {
      unverifiedComparison: comparison.unverifiedComparison,
    }),
    ...(windowEnd === undefined ? {} : { window_end: windowEnd }),
    ...(sinceMinutes > 0 && splitMs !== undefined
      ? {
          since_change: {
            matches: sinceMatches,
            minutes: sinceMinutes,
            per_hour: Math.round((sinceMatches * (HOUR_MS / MINUTE_MS)) / sinceMinutes),
            ...comparison.counts,
          },
        }
      : {}),
  };
};

/**
 * The digest of matches per whole hour before a change, from the hours that began at or after the
 * source's first line (earlier or partial hours would read as quiet). Undefined if none is left.
 */
export const toHistoryDigest = (
  table: EsqlTable,
  dataStartMs: number
): HistoryDigest | undefined => {
  const hours = (readBuckets(table) ?? []).filter(
    ({ period }) => Date.parse(period) >= dataStartMs
  );
  const level = toLevel(hours.map(({ matches: count }) => count));
  if (level === undefined) return undefined;
  const { lowest, highest, median } = level;
  return {
    hours: hours.length,
    hours_with_matches: hours.filter(({ matches: count }) => count > 0).length,
    ...nonZeroSpan(hours),
    level: { lowest, highest, median },
    data_start: new Date(dataStartMs).toISOString(),
  };
};
