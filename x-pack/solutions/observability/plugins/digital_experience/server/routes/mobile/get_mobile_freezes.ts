/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { DigitalExperienceIndices } from '../../../common/indices';
import { mobileDocuments } from '../../../common/mobile/documents';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../common/mobile/fields';
import { mobilePanelQuery, type MobilePanelFilters } from '../../../common/mobile/filters';
import { withFreezeSeries, type FreezeSeriesRow } from '../../../common/mobile/freezes';
import type { MobileFreezesPoint, MobileFreezesResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import {
  allBucketTimestamps,
  fillBuckets,
  getBucketTimestamps,
} from '../../lib/mobile/bucket_timestamps';

export interface GetMobileFreezesParams {
  esClient: TracedElasticsearchClient;
  indices: DigitalExperienceIndices;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** The time zone of the series' buckets. */
  timeZone: string;
}

const emptyPoint = (timestamp: number): MobileFreezesPoint => ({ timestamp, anr: 0, hang: 0 });

/** One point per bucket with freezes, each kind in its own count. */
const toPoints = (rows: readonly FreezeSeriesRow[]): MobileFreezesPoint[] => {
  const byTimestamp = new Map<number, MobileFreezesPoint>();
  rows.forEach((row) => {
    const timestamp = Date.parse(row[RESULT_COLUMNS.bucket]);
    const point = byTimestamp.get(timestamp) ?? emptyPoint(timestamp);
    point[row[RESULT_COLUMNS.kind]] += row[RESULT_COLUMNS.freezes];
    byTimestamp.set(timestamp, point);
  });
  return [...byTimestamp.values()];
};

/** The ANRs and hangs per bucket of the range, every bucket included, and their totals. */
export const getMobileFreezes = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: GetMobileFreezesParams): Promise<MobileFreezesResponse> => {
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
    indices,
    logsOnly: true,
  });
  bucketTimestamps.catch(() => {});
  const rows = await runEsql<FreezeSeriesRow>(
    esClient,
    'get_mobile_freezes',
    withFreezeSeries(
      mobilePanelQuery(filters, mobileDocuments({ indices, logsOnly: true })),
      histogram.interval
    ),
    // Lucene skips the logs without a kind before ES|QL reads them; `exists` matches none where the
    // kind is unmapped or mapped as another type, where a query on its values would fail.
    {
      bool: {
        filter: [
          timeFilter(start, end, environment),
          { exists: { field: MOBILE_FIELDS.errorKind } },
        ],
      },
    },
    timeZone
  );
  const points = toPoints(rows);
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
