/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSources } from '../../../common/indices';
import {
  emptyMobileRenderingPoint,
  mobileRenderingQuery,
  toMobileRenderingPoint,
  type MobileRenderingRow,
} from '../../../common/mobile/rendering';
import type { MobileRenderingResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';
import type { MobileSeriesSearch } from './mobile_params';

/**
 * The rendering quality of screen visits per bucket of the range, read from the rendering events,
 * every bucket included. The tab's KQL query is on the session summaries' fields, so it doesn't
 * apply.
 */
export const getMobileRendering = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<Omit<MobileRenderingResponse, 'isPartial'>> => {
  const histogram = { interval: getHistogramInterval(start, end), start, end };
  const logs = toSources(indices.logs);
  // Started with the rendering query, but awaited only when there is frame data, so a response
  // without any neither waits for it nor fails with it.
  const bucketTimestamps = getBucketTimestamps({
    esClient,
    operationName: 'get_mobile_rendering_buckets',
    start,
    end,
    interval: histogram.interval,
    timeZone,
    indices: logs,
  });
  bucketTimestamps.catch(() => {});
  const rows = await runEsql<MobileRenderingRow>(
    esClient,
    'get_mobile_rendering',
    mobileRenderingQuery(filters, { environment, logs }, histogram.interval),
    timeFilter(start, end, undefined),
    timeZone
  );
  // Apps on SDKs without frame data stop here, without searching for the empty buckets
  if (rows.length === 0) {
    return { histogram, points: [] };
  }
  const points = rows.map(toMobileRenderingPoint);
  // Every bucket, so the charts leave a gap where there was no frame data
  const timestamps = allBucketTimestamps(
    await bucketTimestamps,
    points.map(({ timestamp }) => timestamp)
  );
  return { histogram, points: fillBuckets(points, timestamps, emptyMobileRenderingPoint) };
};
