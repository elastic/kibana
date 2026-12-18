/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { LensAttributes, XYConfigESQL } from '@kbn/lens-embeddable-utils';
import { LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import {
  NETWORK_TREND_COLUMNS,
  type NetworkTrendQueryParams,
  requestFailureRateTrendQuery,
  requestLatencyTrendQuery,
  requestStatusTrendQuery,
} from '../../../../common/network_trend_esql';
import { keepPartialTimeBuckets } from '../../application_details/otel_overview/utils/vital_trend_lens';

/** What the Network tab's chart shows over the time range. */
export const NETWORK_TREND = {
  latency: 'latency',
  failureRate: 'failureRate',
  status: 'status',
} as const;

export type NetworkTrend = (typeof NETWORK_TREND)[keyof typeof NETWORK_TREND];

export const NETWORK_TRENDS: readonly NetworkTrend[] = [
  NETWORK_TREND.latency,
  NETWORK_TREND.failureRate,
  NETWORK_TREND.status,
];

export interface NetworkTrendColors {
  p50: string;
  p95: string;
  average: string;
  failureRate: string;
  success: string;
  redirect: string;
  clientError: string;
  serverError: string;
  noResponse: string;
}

const TITLES: Record<NetworkTrend, string> = {
  [NETWORK_TREND.latency]: i18n.translate('xpack.digitalExperience.network.trends.latencyTitle', {
    defaultMessage: 'Request latency',
  }),
  [NETWORK_TREND.failureRate]: i18n.translate(
    'xpack.digitalExperience.network.trends.failureRateTitle',
    { defaultMessage: 'Failed requests' }
  ),
  [NETWORK_TREND.status]: i18n.translate('xpack.digitalExperience.network.trends.statusTitle', {
    defaultMessage: 'Requests by response status',
  }),
};

/** The title of a trend's chart, which Inspect and Open in Discover show too. */
export const networkTrendTitle = (trend: NetworkTrend): string => TITLES[trend];

const SERIES_LABELS = {
  p50: i18n.translate('xpack.digitalExperience.network.trends.medianLabel', {
    defaultMessage: 'Median',
  }),
  p95: i18n.translate('xpack.digitalExperience.network.trends.p95Label', {
    defaultMessage: '95th percentile',
  }),
  average: i18n.translate('xpack.digitalExperience.network.trends.averageLabel', {
    defaultMessage: 'Average',
  }),
  failureRate: i18n.translate('xpack.digitalExperience.network.trends.failedLabel', {
    defaultMessage: 'Failed',
  }),
  success: i18n.translate('xpack.digitalExperience.network.trends.successLabel', {
    defaultMessage: '2xx',
  }),
  redirect: i18n.translate('xpack.digitalExperience.network.trends.redirectLabel', {
    defaultMessage: '3xx',
  }),
  clientError: i18n.translate('xpack.digitalExperience.network.trends.clientErrorLabel', {
    defaultMessage: '4xx',
  }),
  serverError: i18n.translate('xpack.digitalExperience.network.trends.serverErrorLabel', {
    defaultMessage: '5xx',
  }),
  noResponse: i18n.translate('xpack.digitalExperience.network.trends.noResponseLabel', {
    defaultMessage: 'No response',
  }),
} as const;

const chartBase = (title: string, { showLegend }: { showLegend: boolean }) =>
  ({
    type: 'xy',
    title,
    legend: { visibility: showLegend ? 'visible' : 'hidden', position: 'bottom' },
    // The panel names the metric and the time range speaks for itself.
    axis: { x: { title: { visible: false } }, y: { title: { visible: false } } },
  }) as const;

const layerBase = (query: string) =>
  ({
    data_source: { type: 'esql', query },
    ignore_global_filters: false,
    sampling: 1,
    x: { column: NETWORK_TREND_COLUMNS.time },
  }) as const;

const latencyConfig = (query: string, colors: NetworkTrendColors, title: string): XYConfigESQL => {
  const format = { type: 'duration', from: 'ms', to: 'auto', decimals: 1, compact: true } as const;
  return {
    ...chartBase(title, { showLegend: true }),
    layers: [
      {
        type: 'line',
        ...layerBase(query),
        y: [
          {
            column: NETWORK_TREND_COLUMNS.p50,
            label: SERIES_LABELS.p50,
            format,
            color: { type: 'static', color: colors.p50 },
          },
          {
            column: NETWORK_TREND_COLUMNS.p95,
            label: SERIES_LABELS.p95,
            format,
            color: { type: 'static', color: colors.p95 },
          },
          {
            column: NETWORK_TREND_COLUMNS.average,
            label: SERIES_LABELS.average,
            format,
            color: { type: 'static', color: colors.average },
          },
        ],
      },
    ],
  };
};

const failureRateConfig = (
  query: string,
  colors: NetworkTrendColors,
  title: string
): XYConfigESQL => ({
  ...chartBase(title, { showLegend: false }),
  layers: [
    {
      type: 'line',
      ...layerBase(query),
      y: [
        {
          column: NETWORK_TREND_COLUMNS.failureRate,
          label: SERIES_LABELS.failureRate,
          format: { type: 'percent', decimals: 1, compact: false },
          color: { type: 'static', color: colors.failureRate },
        },
      ],
    },
  ],
});

const statusConfig = (query: string, colors: NetworkTrendColors, title: string): XYConfigESQL => {
  const format = { type: 'number', decimals: 1, compact: true } as const;
  const series = [
    ['success', NETWORK_TREND_COLUMNS.success],
    ['redirect', NETWORK_TREND_COLUMNS.redirect],
    ['clientError', NETWORK_TREND_COLUMNS.clientError],
    ['serverError', NETWORK_TREND_COLUMNS.serverError],
    ['noResponse', NETWORK_TREND_COLUMNS.noResponse],
  ] as const;
  return {
    ...chartBase(title, { showLegend: true }),
    layers: [
      {
        type: 'bar_stacked',
        ...layerBase(query),
        y: series.map(([key, column]) => ({
          column,
          label: SERIES_LABELS[key],
          format,
          color: { type: 'static', color: colors[key] },
        })),
      },
    ],
  };
};

/** The ES|QL of each trend's chart, with the columns of `NETWORK_TREND_COLUMNS`. */
export interface NetworkTrendQueries {
  latency: string;
  failureRate: string;
  status: string;
}

/**
 * The chart of one trend of an application's HTTP requests, for Lens's embeddable. The queries are
 * the browser's, built from `params`, unless the caller gives its own.
 */
export const networkTrendConfig = ({
  trend,
  params,
  queries,
  colors,
}: {
  trend: NetworkTrend;
  params: NetworkTrendQueryParams;
  queries?: NetworkTrendQueries;
  colors: NetworkTrendColors;
}): XYConfigESQL => {
  const title = TITLES[trend];
  switch (trend) {
    case NETWORK_TREND.latency:
      return latencyConfig(queries?.latency ?? requestLatencyTrendQuery(params), colors, title);
    case NETWORK_TREND.failureRate:
      return failureRateConfig(
        queries?.failureRate ?? requestFailureRateTrendQuery(params),
        colors,
        title
      );
    case NETWORK_TREND.status:
      return statusConfig(queries?.status ?? requestStatusTrendQuery(params), colors, title);
  }
};

/** The chart's Lens attributes, for Lens's embeddable. */
export const networkTrendAttributes = (config: XYConfigESQL): LensAttributes =>
  keepPartialTimeBuckets(new LensConfigBuilder().fromAPIFormat(config), NETWORK_TREND_COLUMNS.time);
