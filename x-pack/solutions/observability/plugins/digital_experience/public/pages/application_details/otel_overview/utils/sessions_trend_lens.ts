/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { LensAttributes, XYConfigESQL } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import { SESSIONS_TREND_COLUMNS } from '../../../../../common/sessions_trend_esql';
import { keepPartialTimeBuckets } from './vital_trend_lens';

/** An area of the sessions per bucket of the range. */
export const sessionsTrendConfig = ({
  title,
  query,
  scope,
  color,
}: {
  /** The chart's title, which Inspect and Open in Discover show too. */
  title: string;
  query: string;
  scope?: estypes.QueryDslQueryContainer;
  color: string;
}): XYConfigESQL => ({
  type: 'xy',
  title,
  ...(scope ? { filters: [{ type: 'dsl' as const, dsl: { query: scope } }] } : {}),
  // The panel names the metric and the time range speaks for itself.
  axis: { x: { title: { visible: false } }, y: { title: { visible: false } } },
  layers: [
    {
      type: 'area',
      data_source: { type: 'esql', query },
      ignore_global_filters: false,
      sampling: 1,
      x: { column: SESSIONS_TREND_COLUMNS.time },
      y: [
        {
          column: SESSIONS_TREND_COLUMNS.sessions,
          label: title,
          // One decimal, so 1,500 reads as 1.5k and not as a second 2k beside 2,000.
          format: { type: 'number', decimals: 1, compact: true },
          color: { type: 'static', color },
        },
      ],
    },
  ],
});

/** The chart's Lens attributes, for Lens's embeddable. */
export const sessionsTrendAttributes = (config: XYConfigESQL): LensAttributes =>
  keepPartialTimeBuckets(
    new LensConfigBuilder().fromAPIFormat(config),
    SESSIONS_TREND_COLUMNS.time
  );
