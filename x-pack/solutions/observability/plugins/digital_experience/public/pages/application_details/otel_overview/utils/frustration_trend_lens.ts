/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensAttributes, XYConfigESQL } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import { FRUSTRATION_TREND_COLUMNS } from '../../../../../common/frustration_trend_esql';
import { keepPartialTimeBuckets } from './vital_trend_lens';

/** Lines of the rage, error and dead clicks per bucket of the range. */
export const frustrationTrendConfig = ({
  title,
  query,
  series,
}: {
  /** The chart's title, which Inspect and Open in Discover show too. */
  title: string;
  query: string;
  /** The label and colour of each signal. */
  series: Record<'rage' | 'error' | 'dead', { label: string; color: string }>;
}): XYConfigESQL => ({
  type: 'xy',
  title,
  axis: { x: { title: { visible: false } }, y: { title: { visible: false } } },
  layers: [
    {
      type: 'line',
      data_source: { type: 'esql', query },
      ignore_global_filters: false,
      sampling: 1,
      x: { column: FRUSTRATION_TREND_COLUMNS.time },
      y: (['rage', 'error', 'dead'] as const).map((signal) => ({
        column: FRUSTRATION_TREND_COLUMNS[signal],
        label: series[signal].label,
        format: { type: 'number', decimals: 0, compact: true },
        color: { type: 'static', color: series[signal].color },
      })),
    },
  ],
});

/** The chart's Lens attributes, for Lens's embeddable. */
export const frustrationTrendAttributes = (config: XYConfigESQL): LensAttributes =>
  keepPartialTimeBuckets(
    new LensConfigBuilder().fromAPIFormat(config),
    FRUSTRATION_TREND_COLUMNS.time
  );
