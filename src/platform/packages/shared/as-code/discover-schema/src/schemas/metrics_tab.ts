/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod';
import {
  DiscoverTabType,
  MAX_METRICS_TAB_DIMENSIONS,
  MAX_METRICS_TAB_STATE_STRING_LENGTH,
  METRICS_GRID_HISTOGRAM_PERCENTILES,
  METRICS_GRID_HISTOGRAM_VISUALIZATIONS,
  METRICS_GRID_SIMPLE_AGGREGATIONS,
  METRICS_GRID_SORT_DIRECTIONS,
  METRICS_GRID_SORT_FIELDS,
} from '@kbn/discover-session-constants';

const simpleAggregationSchema = z.enum(METRICS_GRID_SIMPLE_AGGREGATIONS);

export const discoverSessionApiMetricsTabTypeStateSchema = lazySchema(() =>
  z
    .object({
      type: z.literal(`${DiscoverTabType.Metrics}`).meta({
        description:
          'A tab with saved metrics grid settings. Requires an ES|QL data source. ' +
          'These settings are used only when the query supports the metrics experience.',
      }),
      dimensions: z
        .array(z.string().max(MAX_METRICS_TAB_STATE_STRING_LENGTH))
        .max(MAX_METRICS_TAB_DIMENSIONS)
        .meta({
          description: 'Fields used to group metrics in the metrics grid.',
        }),
      search_term: z.string().max(MAX_METRICS_TAB_STATE_STRING_LENGTH).meta({
        description: 'Search term used to filter metrics in the metrics grid.',
      }),
      counter_aggregation: simpleAggregationSchema.meta({
        description: 'Aggregation applied to counter metric fields.',
      }),
      gauge_aggregation: simpleAggregationSchema.meta({
        description: 'Aggregation applied to gauge metric fields.',
      }),
      histogram_percentile: z.enum(METRICS_GRID_HISTOGRAM_PERCENTILES).meta({
        description: 'Percentile displayed for histogram metric fields.',
      }),
      histogram_visualization: z.enum(METRICS_GRID_HISTOGRAM_VISUALIZATIONS).optional().meta({
        description:
          'How histogram metrics are drawn. If omitted, Discover uses the distribution chart.',
      }),
      grid_sort_field: z
        .enum(METRICS_GRID_SORT_FIELDS)
        .optional()
        .meta({
          description:
            'Criterion used to order metrics in the metrics grid. ' +
            '`recency` orders by the metrics the viewing user explored most recently in their own browser. ' +
            'If omitted, metrics are ordered alphabetically.',
        }),
      grid_sort_direction: z.enum(METRICS_GRID_SORT_DIRECTIONS).optional().meta({
        description: 'Direction of the metrics grid order. If omitted, defaults to ascending.',
      }),
      show_exemplars: z
        .boolean()
        .optional()
        .meta({
          openapi: { availability: { stability: 'tech_preview', since: '9.7.0' } },
          description:
            'Whether metric exemplars are drawn on the charts. If omitted, they are hidden.',
        }),
    })
    .strict()
);
