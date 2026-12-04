/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FunctionNames } from '@kbn/esql-language';
import type { SerializableRecord } from '@kbn/utility-types';

/**
 * Aggregations supported by the metrics grid.
 * Values come from ES|QL's FunctionNames enum and are converted to plain string literals.
 */
export const METRICS_GRID_SIMPLE_AGGREGATIONS = [
  `${FunctionNames.AVG}`,
  `${FunctionNames.SUM}`,
  `${FunctionNames.MIN}`,
  `${FunctionNames.MAX}`,
] as const;

export type SimpleAggregation = (typeof METRICS_GRID_SIMPLE_AGGREGATIONS)[number];

export enum HistogramPercentileValue {
  P50 = 'p50',
  P75 = 'p75',
  P90 = 'p90',
  P95 = 'p95',
  P99 = 'p99',
}

/**
 * How a histogram metric is drawn. Values match the Lens saved-object
 * `visualizationType` for the same graph. Add a member here to offer another
 * choice. Keep these values aligned with `METRICS_GRID_HISTOGRAM_VISUALIZATIONS`
 * in `@kbn/discover-session-constants`, which the session API validates.
 */
export enum HistogramVisualizationValue {
  LnsXY = 'lnsXY',
  LnsHeatmap = 'lnsHeatmap',
}

export const METRICS_GRID_HISTOGRAM_PERCENTILES = [
  `${HistogramPercentileValue.P50}`,
  `${HistogramPercentileValue.P75}`,
  `${HistogramPercentileValue.P90}`,
  `${HistogramPercentileValue.P95}`,
  `${HistogramPercentileValue.P99}`,
] as const;

/**
 * Which percentile bucket to use when the metric's aggregation is
 * `PERCENTILE(field, N)`. There is no per-percentile ES|QL function name to
 * derive this from (only `FunctionNames.PERCENTILE` itself, which names the
 * function, not the requested percentile), so these remain their own
 * literal union; the function name itself is sourced from `FunctionNames`
 * wherever it's used to build the aggregation expression.
 */
export type HistogramPercentile = (typeof METRICS_GRID_HISTOGRAM_PERCENTILES)[number];

export const METRICS_GRID_HISTOGRAM_VISUALIZATIONS = [
  `${HistogramVisualizationValue.LnsXY}`,
  `${HistogramVisualizationValue.LnsHeatmap}`,
] as const;

export type HistogramVisualization = (typeof METRICS_GRID_HISTOGRAM_VISUALIZATIONS)[number];

export const isHistogramVisualization = (value: unknown): value is HistogramVisualization =>
  typeof value === 'string' &&
  (METRICS_GRID_HISTOGRAM_VISUALIZATIONS as readonly string[]).includes(value);

/** True when this visualization draws a heatmap instead of the percentile series. */
export const isHistogramHeatmapVisualization = (visualization: HistogramVisualization): boolean =>
  visualization === 'lnsHeatmap';

/**
 * Id of the Lens XY overlay provider that `showExemplars` turns on and off. Declared here, next to
 * the setting, so the Metrics grid and the plugin registering the provider share one definition.
 */
export const EXEMPLARS_OVERLAY_PROVIDER_ID = 'metricsExemplars.exemplars';

export interface MetricsGridSettings extends SerializableRecord {
  counterAggregation: SimpleAggregation;
  gaugeAggregation: SimpleAggregation;
  histogramPercentile: HistogramPercentile;
  histogramVisualization: HistogramVisualization;
  showExemplars: boolean;
  dimensions: string[];
  searchTerm: string;
}

export const METRICS_GRID_SETTINGS_DEFAULTS: MetricsGridSettings = {
  counterAggregation: FunctionNames.SUM,
  gaugeAggregation: FunctionNames.AVG,
  histogramPercentile: 'p95',
  histogramVisualization: 'lnsHeatmap',
  showExemplars: false,
  dimensions: [],
  searchTerm: '',
};
