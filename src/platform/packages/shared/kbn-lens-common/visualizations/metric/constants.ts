/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VisIconType } from '@kbn/chart-icons';
import { KbnPalette, type KbnPaletteId } from '@kbn/palettes';
import type {
  MetricLayoutWithDefault,
  MetricStateDefaults,
  PrimaryMetricPosition,
  MetricStyleTemplatePresetId,
} from './types';

export const LENS_METRIC_ID = 'lnsMetric';

/**
 * Default number of color bands (palette steps) for the metric color-by-value palette.
 */
export const LENS_METRIC_DEFAULT_COLOR_STEPS = 3;

export const LENS_METRIC_GROUP_ID = {
  METRIC: 'metric',
  SECONDARY_METRIC: 'secondaryMetric',
  MAX: 'max',
  BREAKDOWN_BY: 'breakdownBy',
  TREND_METRIC: 'trendMetric',
  TREND_SECONDARY_METRIC: 'trendSecondaryMetric',
  TREND_TIME: 'trendTime',
  TREND_BREAKDOWN_BY: 'trendBreakdownBy',
} as const;

export const LENS_LEGACY_METRIC_STATE_DEFAULTS: Pick<MetricStateDefaults, 'iconAlign'> = {
  iconAlign: 'left' as const,
};

/**
 * Style template presets by primary metric position
 */
export const LENS_METRIC_STYLE_TEMPLATE: Record<
  MetricStyleTemplatePresetId,
  Required<MetricLayoutWithDefault>
> = {
  bottom: {
    titlesTextAlign: 'left',
    primaryPosition: 'bottom',
    primaryAlign: 'right',
    secondaryAlign: 'right',
  },
  middle: {
    titlesTextAlign: 'center',
    primaryPosition: 'middle',
    primaryAlign: 'center',
    secondaryAlign: 'center',
  },
  top: {
    titlesTextAlign: 'left',
    primaryPosition: 'top',
    primaryAlign: 'left',
    secondaryAlign: 'left',
  },
} as const;

const DEFAULT_STYLE_TEMPLATE_PRESET_ID: PrimaryMetricPosition = 'bottom';
export const LENS_METRIC_DEFAULT_STYLE_TEMPLATE_CONFIG =
  LENS_METRIC_STYLE_TEMPLATE[DEFAULT_STYLE_TEMPLATE_PRESET_ID];

/**
 * Defaults for select optional Metric vis state options
 */
export const LENS_METRIC_STATE_DEFAULTS: MetricStateDefaults = {
  ...LENS_METRIC_DEFAULT_STYLE_TEMPLATE_CONFIG,
  iconAlign: 'right',
  valueFontMode: 'default',
  density: 'default',
  secondaryNameVisibility: 'hidden',
  applyColorTo: 'background',
};

export const LENS_METRIC_SECONDARY_DEFAULT_STATIC_COLOR = '#E4E8F1';

// The editor also offers the first (default) palette in reverse.
export const LENS_METRIC_SECONDARY_TREND_PALETTES = [
  KbnPalette.CompareTo,
  KbnPalette.Complementary,
  KbnPalette.Temperature,
] as const satisfies readonly KbnPaletteId[];

export const LENS_METRIC_DEFAULT_TRENDLINE_NAME = 'default';
export const LENS_METRIC_TRENDLINE_NAME = 'metricTrendline';

export const LENS_METRIC_LABEL_POSITION = {
  BOTTOM: 'bottom',
  TOP: 'top',
} as const;

export const LENS_METRIC_SECONDARY_BASELINE_DEFAULT_VALUE = 0;

export const LENS_METRIC_BREAKDOWN_DEFAULT_MAX_COLUMNS = 3;

export const LENS_METRIC_AVAILABLE_METRIC_ICONS = {
  EMPTY: 'empty',
  SORTUP: 'sortUp',
  SORTDOWN: 'sortDown',
  COMPUTE: 'compute',
  ASTERISK: 'asterisk',
  ALERT: 'alert',
  BELL: 'bell',
  BOLT: 'bolt',
  BUG: 'bug',
  EDITOR_COMMENT: 'editorComment',
  FLAG: 'flag',
  HEART: 'heart',
  MAP_MARKER: 'mapMarker',
  PIN: 'pin',
  STAR_EMPTY: 'starEmpty',
  TAG: 'tag',
  GLOBE: 'globe',
  TEMPERATURE: 'temperature',
  ARTICLE: 'article',
  BRANCH: 'branch',
  CALENDAR: 'calendar',
  DOCUMENT: 'document',
  DOCUMENTS: 'documents',
  MONEY: 'money',
  PAYMENT: 'payment',
  PRODUCT_AGENT: 'productAgent',
  SERVER: 'server',
  USER: 'user',
  USERS: 'users',
} as const satisfies Record<string, VisIconType>;

export const LENS_EXPRESSION_METRIC_TRENDLINE_NAME = 'metricTrendline';
