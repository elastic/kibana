/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toAppStart, type AppStartSeriesRow } from '../../../common/mobile/app_starts';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import type { MobileAppStartPoint, MobileAppStartsResponse } from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import {
  mobileAppStartSeriesQuery,
  mobileSummariesScopeQuery,
} from '../../lib/mobile/summary_queries';
import type { MobileSeriesSearch } from './mobile_params';
import { toSources } from '../../../common/indices';

/** The average cold and warm start per bucket of the range from the session summaries, every bucket included. */
export const getMobileAppStarts = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileAppStartsResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  // Started with the starts' query, but awaited only when there are starts, so a response
  // without any neither waits for it nor fails with it.
  const bucketTimestamps = getBucketTimestamps({
    esClient,
    operationName: 'get_mobile_app_start_buckets',
    start,
    end,
    interval: histogram.interval,
    timeZone,
    indices: toSources(indices.mobileSessions),
  });
  bucketTimestamps.catch(() => {});
  const rows = await runEsql<AppStartSeriesRow>(
    esClient,
    'get_mobile_app_starts',
    mobileAppStartSeriesQuery(indices, histogram.interval),
    mobileSummariesScopeQuery({ ...filters, environment, start, end, overlap: false }),
    timeZone
  );
  const points = rows.map((row): MobileAppStartPoint => ({
    timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
    cold: toAppStart(row, 'cold'),
    warm: toAppStart(row, 'warm'),
  }));
  // Most apps on SDKs without app starts stop here, without searching for the empty buckets
  if (!points.some(({ cold, warm }) => cold.count > 0 || warm.count > 0)) {
    return { histogram, points: [] };
  }
  // Every bucket, so the charts leave a gap where there were no starts
  const timestamps = allBucketTimestamps(
    await bucketTimestamps,
    points.map(({ timestamp }) => timestamp)
  );
  return {
    histogram,
    points: fillBuckets(points, timestamps, (timestamp) => ({
      timestamp,
      cold: toAppStart(undefined, 'cold'),
      warm: toAppStart(undefined, 'warm'),
    })),
  };
};
