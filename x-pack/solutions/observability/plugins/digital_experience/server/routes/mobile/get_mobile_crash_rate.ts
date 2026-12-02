/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  crashRateOf,
  withCrashRateSeries,
  type CrashRateSeriesRow,
} from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { mobilePanelQuery } from '../../../common/mobile/filters';
import type { MobileCrashRatePoint, MobileCrashRateResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import type { MobileSeriesSearch } from './mobile_params';

const emptyPoint = (timestamp: number): MobileCrashRatePoint => ({
  timestamp,
  sessions: 0,
  crashedSessions: 0,
  crashRate: null,
});

/** The session crash rate per bucket of the range, every bucket included. */
export const getMobileCrashRate = async ({
  esClient,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileCrashRateResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  const rows = await runEsql<CrashRateSeriesRow>(
    esClient,
    'get_mobile_crash_rate',
    withCrashRateSeries(mobilePanelQuery(filters), histogram.interval),
    timeFilter(start, end, environment),
    timeZone
  );
  const points = rows.map((row): MobileCrashRatePoint => {
    const sessions = row[RESULT_COLUMNS.sessions] ?? 0;
    const crashedSessions = Math.min(row[RESULT_COLUMNS.crashedSessions] ?? 0, sessions);
    return {
      timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
      sessions,
      crashedSessions,
      crashRate: crashRateOf(sessions, crashedSessions),
    };
  });
  if (!points.some(({ sessions }) => sessions > 0)) {
    return { histogram, points: [] };
  }
  const bucketTimestamps = await getBucketTimestamps({
    esClient,
    operationName: 'get_mobile_crash_rate_buckets',
    start,
    end,
    interval: histogram.interval,
    timeZone,
  });
  const timestamps = allBucketTimestamps(
    bucketTimestamps,
    points.map(({ timestamp }) => timestamp)
  );
  return {
    histogram,
    points: fillBuckets(points, timestamps, emptyPoint),
  };
};
