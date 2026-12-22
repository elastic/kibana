/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  Axis,
  BarSeries,
  Chart,
  Fit,
  LineSeries,
  Position,
  ScaleType,
  Settings,
  Tooltip,
} from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type { QueryLogsSummary } from '../../common/types';
import { formatDuration, getIntlTimeZone } from './formatters';

const DAY_MS = 86_400_000;
const CHART_HEIGHT = 240;

interface PerformanceChartProps {
  summary: QueryLogsSummary;
  timeZone: string;
}

export const PerformanceChart = ({
  summary: { from, to, intervalMs, buckets, total },
  timeZone,
}: PerformanceChartProps) => {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const locale = i18n.getLocale();
  const intlZone = getIntlTimeZone(timeZone);
  // Elastic Charts rejects Kibana's "local" placeholder and logs a warning for every series.
  const chartTimeZone = intlZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tickFormatter = new Intl.DateTimeFormat(locale, {
    timeZone: intlZone,
    dateStyle: to - from >= DAY_MS ? 'short' : undefined,
    timeStyle: 'short',
  });
  const tooltipFormatter = new Intl.DateTimeFormat(locale, {
    timeZone: intlZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const countFormatter = new Intl.NumberFormat(locale);
  const volumeData = buckets.map((bucket) => ({
    ...bucket,
    other: bucket.count - bucket.problems,
  }));
  // Buckets without latency are omitted because Elastic Charts warns about null values.
  // Fit.None keeps them as gaps instead of joining the points on either side.
  const medianData = buckets.filter(({ median }) => median !== null);
  const p95Data = buckets.filter(({ p95 }) => p95 !== null);
  const sharedSeriesProps = {
    timeZone: chartTimeZone,
    xScaleType: ScaleType.Time,
    yScaleType: ScaleType.Linear,
    xAccessor: 'timestamp',
  } as const;
  const volumeLabel = i18n.translate('xpack.queryLogs.performanceChart.volumeLabel', {
    defaultMessage: 'Queries',
  });

  return (
    <Chart size={{ width: '100%', height: CHART_HEIGHT }}>
      <Settings
        baseTheme={baseTheme}
        locale={locale}
        ariaLabel={i18n.translate('xpack.queryLogs.performanceChart.ariaLabel', {
          defaultMessage:
            'Query volume split into problems and other queries, median latency, and 95th percentile latency over time',
        })}
        ariaUseDefaultSummary
        showLegend
        legendPosition={Position.Bottom}
        xDomain={{ min: from, max: to, minInterval: intervalMs }}
      />
      <Tooltip
        headerFormatter={({ value }) => {
          const timestamp = Number(value);
          const date = tooltipFormatter.format(timestamp);
          const bucket = buckets.find((item) => item.timestamp === timestamp);
          return bucket
            ? i18n.translate('xpack.queryLogs.performanceChart.totalTooltip', {
                defaultMessage: '{date} · Total queries: {count, number}',
                values: { date, count: bucket.count },
              })
            : date;
        }}
      />
      <Axis
        id="time"
        position={Position.Bottom}
        tickFormat={tickFormatter.format}
        gridLine={{ visible: false }}
      />
      <Axis
        id="volume"
        groupId="volume"
        domain={total === 0 ? { min: 0, max: 1 } : undefined}
        position={Position.Left}
        title={volumeLabel}
        integersOnly
        tickFormat={countFormatter.format}
      />
      <Axis
        id="latency"
        groupId="latency"
        position={Position.Right}
        title={i18n.translate('xpack.queryLogs.performanceChart.latencyLabel', {
          defaultMessage: 'Latency',
        })}
        tickFormat={(value) => formatDuration(value)}
        gridLine={{ visible: false }}
      />
      {[
        {
          id: 'other',
          name: i18n.translate('xpack.queryLogs.performanceChart.otherQueriesLabel', {
            defaultMessage: 'Other queries',
          }),
          opacity: 0.45,
        },
        {
          id: 'problems',
          name: i18n.translate('xpack.queryLogs.performanceChart.problemsLabel', {
            defaultMessage: 'Problems',
          }),
          color: euiTheme.colors.danger,
          opacity: 1,
        },
      ].map(({ id, name, color, opacity }) => (
        <BarSeries
          {...sharedSeriesProps}
          key={id}
          id={id}
          data={volumeData}
          groupId="volume"
          name={name}
          color={color}
          yAccessors={[id]}
          stackAccessors={['timestamp']}
          barSeriesStyle={{ rect: { opacity } }}
          enableHistogramMode
        />
      ))}
      <LineSeries
        {...sharedSeriesProps}
        id="median"
        data={medianData}
        fit={Fit.None}
        groupId="latency"
        name={i18n.translate('xpack.queryLogs.performanceChart.medianLabel', {
          defaultMessage: 'Median latency',
        })}
        yAccessors={['median']}
        color={euiTheme.colors.textParagraph}
      />
      <LineSeries
        {...sharedSeriesProps}
        id="p95"
        data={p95Data}
        fit={Fit.None}
        groupId="latency"
        name={i18n.translate('xpack.queryLogs.performanceChart.p95Label', {
          defaultMessage: 'p95 latency',
        })}
        yAccessors={['p95']}
      />
    </Chart>
  );
};
