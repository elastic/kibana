/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { MAX_SERIES_ROWS } from '../esql_values';
import { SCREEN_RENDERING_EVENT } from '../otel_data';
import type { HistogramInterval } from '../types/applications';
import type { MobileRenderingPoint } from '../types/mobile';
import { mobileDocuments } from './documents';
import { RESULT_COLUMNS, mobileColumn, resultColumn } from './fields';
import { mobilePanelQuery, withEnvironment, type MobilePanelFilters } from './filters';
import { shareOf, toEsqlDuration } from './series';

/** One row of `mobileRenderingQuery`. ES|QL drops a column that is null in every row. */
export interface MobileRenderingRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.visits]?: number | null;
  [RESULT_COLUMNS.frozenVisits]?: number | null;
  [RESULT_COLUMNS.slowFrames]?: number | null;
  [RESULT_COLUMNS.totalFrames]?: number | null;
}

/**
 * Per bucket of `interval`, the screen visits that sent frame data, those with a frozen frame, and
 * the frames over 16 ms (slow and frozen, which the SDKs count apart) and all frames of those visits. A rendering event without a frame count is left out, so
 * the rates only cover visits with frame data.
 */
export const mobileRenderingQuery = (
  filters: MobilePanelFilters,
  { environment, logs }: { environment?: string; logs: readonly string[] },
  interval: HistogramInterval
): ComposerQuery => {
  const total = esql.col('frame_total');
  const slow = esql.col('frame_slow');
  const frozen = esql.col('frame_frozen');
  const bucket = resultColumn('bucket');
  return withEnvironment(mobilePanelQuery(filters, mobileDocuments({ indices: logs })), environment)
    .pipe`WHERE ${mobileColumn('eventName')} == ${SCREEN_RENDERING_EVENT}`.pipe`EVAL
      ${total} = TO_LONG(${mobileColumn('frameCount')}),
      ${slow} = COALESCE(TO_LONG(${mobileColumn('frameSlowCount')}), 0),
      ${frozen} = COALESCE(TO_LONG(${mobileColumn('frameFrozenCount')}), 0)`
    .pipe`WHERE ${total} > 0`.pipe`STATS
      ${resultColumn('visits')} = COUNT(*),
      ${resultColumn('frozenVisits')} = COUNT(*) WHERE ${frozen} > 0,
      ${resultColumn('slowFrames')} = SUM(${slow} + ${frozen}),
      ${resultColumn('totalFrames')} = SUM(${total})
      BY ${bucket} = TBUCKET(${toEsqlDuration(interval)})`.pipe`SORT ${bucket}`
    .pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

/** The point of a bucket; a rate is `null` without the visits or frames it divides by. */
export const toMobileRenderingPoint = (row: MobileRenderingRow): MobileRenderingPoint => {
  const visits = row[RESULT_COLUMNS.visits] ?? 0;
  return {
    timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
    visits,
    frozenVisitRate: shareOf(visits, row[RESULT_COLUMNS.frozenVisits] ?? 0),
    slowFrameRate: shareOf(
      row[RESULT_COLUMNS.totalFrames] ?? 0,
      row[RESULT_COLUMNS.slowFrames] ?? 0
    ),
  };
};

/** A bucket without frame data. */
export const emptyMobileRenderingPoint = (timestamp: number): MobileRenderingPoint => ({
  timestamp,
  visits: 0,
  frozenVisitRate: null,
  slowFrameRate: null,
});
