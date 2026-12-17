/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { crashRateOf, type CrashRateSeriesRow } from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { MIN_BUCKET_SESSIONS } from '../../../common/mobile/releases';
import type { MobileCrashRatePoint, MobileCrashRateResponse } from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import {
  mobileCrashRateSeriesQuery,
  mobileSummariesScopeQuery,
} from '../../lib/mobile/summary_queries';
import type { MobileSeriesSearch } from './mobile_params';
import { toSources } from '../../../common/indices';

const emptyPoint = (timestamp: number): MobileCrashRatePoint => ({
  timestamp,
  sessions: 0,
  crashedSessions: 0,
  crashRate: null,
});

/** The session crash rate per bucket of the range from the session summaries, every bucket included. */
export const getMobileCrashRate = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileCrashRateResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  // Started with the crash rate's query, but awaited only when there are sessions, so a response
  // without any neither waits for it nor fails with it.
  const bucketTimestamps = getBucketTimestamps({
    esClient,
    operationName: 'get_mobile_crash_rate_buckets',
    start,
    end,
    interval: histogram.interval,
    timeZone,
    indices: toSources(indices.mobileSessions),
  });
  bucketTimestamps.catch(() => {});
  const rows = await runEsql<CrashRateSeriesRow>(
    esClient,
    'get_mobile_crash_rate',
    mobileCrashRateSeriesQuery(indices, histogram.interval),
    mobileSummariesScopeQuery({ ...filters, environment, start, end, overlap: false }),
    timeZone
  );
  const points = rows.map((row): MobileCrashRatePoint => {
    const sessions = row[RESULT_COLUMNS.sessions] ?? 0;
    const crashedSessions = Math.min(row[RESULT_COLUMNS.crashedSessions] ?? 0, sessions);
    return {
      timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
      sessions,
      crashedSessions,
      crashRate: sessions >= MIN_BUCKET_SESSIONS ? crashRateOf(sessions, crashedSessions) : null,
    };
  });
  if (!points.some(({ sessions }) => sessions > 0)) {
    return { histogram, points: [] };
  }
  const timestamps = allBucketTimestamps(
    await bucketTimestamps,
    points.map(({ timestamp }) => timestamp)
  );
  return {
    histogram,
    points: fillBuckets(points, timestamps, emptyPoint),
  };
};
