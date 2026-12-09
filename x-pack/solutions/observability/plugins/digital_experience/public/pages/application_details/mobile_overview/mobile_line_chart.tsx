/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  Axis,
  Chart,
  CurveType,
  LineSeries,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  type TooltipProps,
  type YDomainRange,
} from '@elastic/charts';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { HistogramBuckets } from '../../../../common/types/applications';
import { PartialBucketsEndzones } from '../../../components/partial_buckets_endzones';
import { useFormatters } from '../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../utils/brush_time_range';
import { getTimeChartXDomain } from '../../../utils/histogram_interval';
import { ChartPanel } from './chart_panel';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };

export interface MobileLineChartProps<TDatum extends { timestamp: number }> {
  'data-test-subj': string;
  title: string;
  tooltip: string;
  hasData: boolean;
  emptyMessage: string;
  data: TDatum[];
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
  seriesId: string;
  seriesName: string;
  yAccessor: keyof TDatum & string;
  color: string;
  yAxisId: string;
  yDomain?: YDomainRange;
  formatValue: (value: number) => string;
  tooltipFooter?: (datum: TDatum) => string | null;
  tooltipFooterTestSubj?: string;
}

/** Single-series mobile Overview time chart in a `ChartPanel`, with brush-to-zoom and endzones. */
export function MobileLineChart<TDatum extends { timestamp: number }>({
  'data-test-subj': dataTestSubj,
  title,
  tooltip,
  hasData,
  emptyMessage,
  data,
  histogram,
  onTimeRangeSelect,
  seriesId,
  seriesName,
  yAccessor,
  color,
  yAxisId,
  yDomain,
  formatValue,
  tooltipFooter,
  tooltipFooterTestSubj,
}: MobileLineChartProps<TDatum>): React.ReactElement {
  const baseTheme = useElasticChartsTheme();
  const { formatDate, timeZone } = useFormatters();
  const xDomain = useMemo(
    () => getTimeChartXDomain({ points: data, histogram, timeZone, hasBars: false }),
    [data, histogram, timeZone]
  );
  const yAccessors = useMemo(() => [yAccessor], [yAccessor]);
  const onBrushEnd = useMemo(() => onBrushTimeRange(onTimeRangeSelect), [onTimeRangeSelect]);
  const headerFormatter = useCallback<NonNullable<TooltipProps['headerFormatter']>>(
    ({ value }) => formatDate(value),
    [formatDate]
  );
  const TooltipFooter = useCallback<Exclude<NonNullable<TooltipProps<TDatum>['footer']>, string>>(
    ({ items: [item] }) => {
      const text = item?.datum ? tooltipFooter?.(item.datum) : null;
      return text ? (
        <EuiText size="xs" color="subdued" data-test-subj={tooltipFooterTestSubj}>
          {text}
        </EuiText>
      ) : null;
    },
    [tooltipFooter, tooltipFooterTestSubj]
  );

  return (
    <ChartPanel
      data-test-subj={dataTestSubj}
      title={title}
      tooltip={tooltip}
      hasData={hasData}
      emptyMessage={emptyMessage}
    >
      <Chart size={CHART_SIZE}>
        <Settings
          baseTheme={baseTheme}
          locale={i18n.getLocale()}
          xDomain={xDomain}
          showLegend
          legendPosition={Position.Bottom}
          onBrushEnd={onBrushEnd}
        />
        <Tooltip<TDatum> headerFormatter={headerFormatter} footer={TooltipFooter} />
        <PartialBucketsEndzones xDomain={xDomain} />
        <Axis id="time" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
        <Axis
          id={yAxisId}
          position={Position.Left}
          domain={yDomain}
          gridLine={GRID_LINE}
          ticks={3}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatValue}
        />
        <LineSeries
          id={seriesId}
          name={seriesName}
          color={color}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="timestamp"
          yAccessors={yAccessors}
          data={data}
          curve={CurveType.CURVE_MONOTONE_X}
          timeZone={timeZone}
        />
      </Chart>
    </ChartPanel>
  );
}
