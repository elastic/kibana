/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import type { FreezeSeriesRow } from '../../../common/mobile/freezes';
import { MOBILE_SESSIONS_INDEX_PATTERN } from '../../../common/sessions';
import type { MobileFreezesPoint, MobileFreezesResponse } from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import {
  mobileFreezeSeriesQuery,
  mobileSummariesScopeQuery,
} from '../../lib/mobile/summary_queries';
import type { MobileSeriesSearch } from './mobile_params';

const emptyPoint = (timestamp: number): MobileFreezesPoint => ({ timestamp, anr: 0, hang: 0 });

/** The ANRs and hangs per bucket of the range from the session summaries, every bucket included, and their totals. */
export const getMobileFreezes = async ({
  esClient,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileFreezesResponse> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  // Started with the freezes' query, but awaited only when there are freezes, so a response
  // without any neither waits for it nor fails with it.
  const bucketTimestamps = getBucketTimestamps({
    esClient,
    operationName: 'get_mobile_freeze_buckets',
    start,
    end,
    interval: histogram.interval,
    timeZone,
    indices: [MOBILE_SESSIONS_INDEX_PATTERN],
  });
  bucketTimestamps.catch(() => {});
  const rows = await runEsql<FreezeSeriesRow>(
    esClient,
    'get_mobile_freezes',
    mobileFreezeSeriesQuery(histogram.interval),
    mobileSummariesScopeQuery({ ...filters, environment, start, end, overlap: false }),
    timeZone
  );
  const points = rows
    .map(
      (row): MobileFreezesPoint => ({
        timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
        anr: row[RESULT_COLUMNS.anrs] ?? 0,
        hang: row[RESULT_COLUMNS.hangs] ?? 0,
      })
    )
    .filter(({ anr, hang }) => anr > 0 || hang > 0);
  const totals = points.reduce(
    (sum, { anr, hang }) => ({ anr: sum.anr + anr, hang: sum.hang + hang }),
    { anr: 0, hang: 0 }
  );
  if (points.length === 0) {
    return { histogram, points, totals };
  }
  const timestamps = allBucketTimestamps(
    await bucketTimestamps,
    points.map(({ timestamp }) => timestamp)
  );
  return { histogram, points: fillBuckets(points, timestamps, emptyPoint), totals };
};
