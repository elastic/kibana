/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import {
  MAX_FAILURE_BREAKDOWN_ENTRIES,
  REQUEST_UNIT,
  SOURCE_FAILURE_CLASS_STATUS,
  SOURCE_FAILURE_OUTCOME,
  STATS_COLUMN,
} from '../constants';
import { groupById, indexById, numberOrNull, stringOrNull, type EsqlRow } from './esql_rows';
import { toItemRate, toPercentage, toRequestRate } from './stats_values';

/** A class, or the whole, of the failed requests of a source with no data. */
const noRequestFailure = () => ({
  rate: toRequestRate(null),
  percentage: toPercentage(null, null),
});

/** The requests of a source with no data: every rate and percentage is null, in `{request}`. */
export const noSourceRequests = (): StreamsUnit.StatsSourceRequests => ({
  rate: toRequestRate(null),
  failed: {
    ...noRequestFailure(),
    authentication: noRequestFailure(),
    authorization: noRequestFailure(),
    throttled: noRequestFailure(),
  },
});

export const noSourceStats = (): StreamsUnit.StatsSourceResult => ({
  events: { accepted: { rate: toItemRate(null) } },
  requests: noSourceRequests(),
});

/**
 * Places the rows of the source query, one per source that has items in the window, into the
 * result of each of them. A rate that ES|QL returned as null stays no data. The requests come from
 * their own query, so they start as no data here.
 */
export const mapSourceStatsRows = ({
  rows,
}: {
  rows: EsqlRow[];
}): Record<string, StreamsUnit.StatsSourceResult> =>
  Object.fromEntries(
    Object.entries(indexById(rows, STATS_COLUMN.id)).map(([id, row]) => [
      id,
      {
        ...noSourceStats(),
        events: { accepted: { rate: toItemRate(numberOrNull(row[STATS_COLUMN.acceptedRate])) } },
      },
    ])
  );

/** One row of the requests query that has requests, read. */
interface RequestRow {
  requests: number;
  coveredFrom: number;
  statusCode: number | null;
  failed: boolean;
}

const readRequestRows = (rows: EsqlRow[]): RequestRow[] =>
  rows.flatMap((row) => {
    const requests = numberOrNull(row[STATS_COLUMN.requests]);
    const coveredFrom = stringOrNull(row[STATS_COLUMN.coveredFrom]);
    if (requests === null || coveredFrom === null) return [];

    return [
      {
        requests,
        coveredFrom: Date.parse(coveredFrom),
        statusCode: numberOrNull(row[STATS_COLUMN.statusCode]),
        failed: row[STATS_COLUMN.outcome] === SOURCE_FAILURE_OUTCOME,
      },
    ];
  });

const sumRequests = (rows: RequestRow[]): number =>
  rows.reduce((total, { requests }) => total + requests, 0);

/**
 * The requests of one source from its rows. The rates divide the sums by the time from the
 * earliest start of any of its rows to the end of the window, as the accepted rate does. A class is
 * the failed requests of its status, so it is never more than the failed requests. The failed
 * statuses are the failed requests by status, highest rate first, limited to
 * `MAX_FAILURE_BREAKDOWN_ENTRIES`. A failed request with no status counts in the failed rate only.
 */
const toSourceRequests = (rows: EsqlRow[], windowEnd: string): StreamsUnit.StatsSourceRequests => {
  const read = readRequestRows(rows);
  if (read.length === 0) return noSourceRequests();

  const elapsedSeconds =
    (Date.parse(windowEnd) - Math.min(...read.map(({ coveredFrom }) => coveredFrom))) / 1000;
  const seconds = elapsedSeconds > 0 ? elapsedSeconds : null;
  const total = sumRequests(read);
  const failedRows = read.filter(({ failed }) => failed);
  const toFailure = (count: number) => ({
    rate: toRequestRate(seconds !== null ? count / seconds : null),
    percentage: toPercentage(count, total),
  });
  const ofStatus = (status: number) =>
    toFailure(sumRequests(failedRows.filter(({ statusCode }) => statusCode === status)));

  const byStatus = new Map<number, number>();
  for (const { statusCode, requests } of failedRows) {
    if (statusCode !== null) byStatus.set(statusCode, (byStatus.get(statusCode) ?? 0) + requests);
  }
  const breakdown = [...byStatus.entries()]
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_FAILURE_BREAKDOWN_ENTRIES)
    .map(([statusCode, count]) => ({ status_code: statusCode, ...toFailure(count) }));

  return {
    rate: toRequestRate(seconds !== null ? total / seconds : null),
    failed: {
      ...toFailure(sumRequests(failedRows)),
      authentication: ofStatus(SOURCE_FAILURE_CLASS_STATUS.authentication),
      authorization: ofStatus(SOURCE_FAILURE_CLASS_STATUS.authorization),
      throttled: ofStatus(SOURCE_FAILURE_CLASS_STATUS.throttled),
      ...(breakdown.length > 0 ? { breakdown } : {}),
    },
  };
};

/**
 * The requests of each source in the rows of the requests query. A source with no rows is not in
 * it.
 */
export const mapSourceRequestRows = ({
  rows,
  windowEnd,
}: {
  rows: EsqlRow[];
  windowEnd: string;
}): Record<string, StreamsUnit.StatsSourceRequests> =>
  Object.fromEntries(
    Object.entries(groupById(rows, STATS_COLUMN.id)).map(([id, sourceRows]) => [
      id,
      toSourceRequests(sourceRows, windowEnd),
    ])
  );

/** The series of a source that asked for one and has nothing in it: no points, unlike not asked. */
export const noSourceRequestSeries = (bucketMs: number): StreamsUnit.StatsSourceRequestSeries => ({
  bucket_ms: bucketMs,
  unit: REQUEST_UNIT,
  points: [],
});

/**
 * The series of each source in the rows of the series query, one row per source and bucket, sorted
 * by bucket. A null count is 0, and a row with no count at all is left out, so a bucket with no
 * requests has no point. A source with no rows is not in the result.
 */
export const mapSourceRequestSeries = ({
  rows,
  bucketMs,
}: {
  rows: EsqlRow[];
  bucketMs: number;
}): Record<string, StreamsUnit.StatsSourceRequestSeries> =>
  Object.fromEntries(
    Object.entries(groupById(rows, STATS_COLUMN.id)).map(([id, sourceRows]) => [
      id,
      {
        ...noSourceRequestSeries(bucketMs),
        points: sourceRows.flatMap((row) => {
          const counts = {
            total: numberOrNull(row[STATS_COLUMN.totalRequests]),
            failed: numberOrNull(row[STATS_COLUMN.failedRequests]),
            authentication: numberOrNull(row[STATS_COLUMN.authenticationRequests]),
            authorization: numberOrNull(row[STATS_COLUMN.authorizationRequests]),
            throttled: numberOrNull(row[STATS_COLUMN.throttledRequests]),
          };
          if (Object.values(counts).every((count) => count === null)) return [];

          return [
            {
              start: String(row[STATS_COLUMN.bucket]),
              total: counts.total ?? 0,
              failed: counts.failed ?? 0,
              authentication: counts.authentication ?? 0,
              authorization: counts.authorization ?? 0,
              throttled: counts.throttled ?? 0,
            },
          ];
        }),
      },
    ])
  );

/** The result of a source with its requests. */
export const withSourceRequests = (
  result: StreamsUnit.StatsSourceResult,
  requests: StreamsUnit.StatsSourceRequests
): StreamsUnit.StatsSourceResult => ({ ...result, requests });

/** The result of a source with its requests series, which only a request that asks has. */
export const withRequestSeries = (
  result: StreamsUnit.StatsSourceResult,
  series: StreamsUnit.StatsSourceRequestSeries
): StreamsUnit.StatsSourceResult => ({
  ...result,
  requests: { ...(result.requests ?? noSourceRequests()), series },
});
