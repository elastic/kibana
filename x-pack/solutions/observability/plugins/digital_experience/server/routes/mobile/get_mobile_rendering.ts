/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { toSources, type DigitalExperienceIndices } from '../../../common/indices';
import { MAX_SERIES_ROWS } from '../../../common/esql_values';
import { mobileDocuments } from '../../../common/mobile/documents';
import { MOBILE_FIELDS, RESULT_COLUMNS, mobileColumn } from '../../../common/mobile/fields';
import {
  mobilePanelQuery,
  withEnvironment,
  type MobilePanelFilters,
} from '../../../common/mobile/filters';
import type { MobileRenderingResponse } from '../../../common/mobile/views';
import { SCREEN_RENDERING_EVENT } from '../../../common/otel_data';
import type { HistogramInterval } from '../../../common/types/applications';
import { runEsql, timeFilter } from '../../lib/esql';
import { getHistogramInterval } from '../../lib/helpers/time_series';
import { bucketOf } from '../../lib/mobile/summary_queries';

export interface MobileRenderingSearch {
  esClient: TracedElasticsearchClient;
  /** The sources of the logs, the space's remote clusters' included. */
  indices: Pick<DigitalExperienceIndices, 'logs'>;
  /** The page's filters; `screen` narrows the chart to the events on that screen. */
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  timeZone: string;
}

interface RenderingRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.visits]?: number | null;
  [RESULT_COLUMNS.frozenVisits]?: number | null;
  [RESULT_COLUMNS.slowFrames]?: number | null;
  [RESULT_COLUMNS.totalFrames]?: number | null;
}

const field = (name: keyof typeof MOBILE_FIELDS): string => `\`${MOBILE_FIELDS[name]}\``;

/**
 * Per bucket, the screen visits that sent a rendering event, those with a frozen frame, and the
 * slow and all frames of those visits. A rendering event without a frame count is left out, so the
 * rates only cover visits with frame data.
 */
export const mobileRenderingQuery = (
  {
    filters,
    environment,
    logs,
  }: { filters: MobilePanelFilters; environment?: string; logs: readonly string[] },
  interval: HistogramInterval
): ComposerQuery =>
  withEnvironment(mobilePanelQuery(filters, mobileDocuments({ indices: logs })), environment)
    .pipe`WHERE ${mobileColumn('eventName')} == ${SCREEN_RENDERING_EVENT}`
    .pipe(
      `EVAL frame_total = TO_LONG(${field('frameCount')}),
        frame_slow = COALESCE(TO_LONG(${field('frameSlowCount')}), 0),
        frame_frozen = COALESCE(TO_LONG(${field('frameFrozenCount')}), 0)`
    )
    .pipe('WHERE frame_total > 0')
    .pipe(
      `STATS ${RESULT_COLUMNS.visits} = COUNT(*),
        ${RESULT_COLUMNS.frozenVisits} = COUNT(*) WHERE frame_frozen > 0,
        ${RESULT_COLUMNS.slowFrames} = SUM(frame_slow),
        ${RESULT_COLUMNS.totalFrames} = SUM(frame_total)
        BY ${bucketOf(interval)}`
    )
    .pipe(`SORT ${RESULT_COLUMNS.bucket} ASC`)
    .pipe(`LIMIT ${MAX_SERIES_ROWS}`);

/** The rendering quality of screen visits per bucket of the range; no buckets without frame data. */
export const getMobileRendering = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileRenderingSearch): Promise<MobileRenderingResponse> => {
  const interval = getHistogramInterval(start, end);
  const rows = await runEsql<RenderingRow>(
    esClient,
    'get_mobile_rendering',
    mobileRenderingQuery({ filters, environment, logs: toSources(indices.logs) }, interval),
    timeFilter(start, end, undefined),
    timeZone
  );
  return {
    histogram: { interval, start, end },
    buckets: rows.map((row) => ({
      timestamp: Date.parse(row[RESULT_COLUMNS.bucket]),
      visits: row[RESULT_COLUMNS.visits] ?? 0,
      frozenVisits: row[RESULT_COLUMNS.frozenVisits] ?? 0,
      slowFrames: row[RESULT_COLUMNS.slowFrames] ?? 0,
      totalFrames: row[RESULT_COLUMNS.totalFrames] ?? 0,
    })),
  };
};
