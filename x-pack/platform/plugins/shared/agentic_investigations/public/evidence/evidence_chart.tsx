/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  AnnotationDomainType,
  Axis,
  BarSeries,
  Chart,
  LineAnnotation,
  LineSeries,
  Position,
  RectAnnotation,
  ScaleType,
  Settings,
  niceTimeFormatter,
} from '@elastic/charts';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { getTimeZone } from '@kbn/visualization-utils';
import moment from 'moment-timezone';
import type { EvidenceChart as EvidenceChartSpec } from '../../common/evidence';

const CHART_HEIGHT = 140;
/** Room beside the plot for point annotation markers, which are drawn outside its edge. */
const ANNOTATION_MARKER_MARGIN = 16;
/** Height of one category in a horizontal bar chart: room for a label wrapped on two lines. */
const CATEGORY_ROW_HEIGHT = 32;
/** Height of one bar when a category holds a bar per series. */
const GROUPED_BAR_HEIGHT = 16;
/** Room below the plot of a horizontal bar chart for the value axis ticks and title. */
const VALUE_AXIS_HEIGHT = 40;
/**
 * Category labels wrap onto a second line, and take at most this share of the width, so long
 * labels never squeeze the bars in a narrow flyout. A label that still does not fit is truncated;
 * the tooltip shows it in full.
 */
const CATEGORY_AXIS_STYLE = {
  maxExtent: '40%',
  tickLabel: { wrapLines: 2, truncate: 'end' },
} as const;

type YAxisUnit = NonNullable<EvidenceChartSpec['y_axis']['unit']>;

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

const compactNumber = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 2,
});

const formatBytes = (value: number): string => {
  let scaled = Math.abs(value);
  let unitIndex = 0;
  while (scaled >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    scaled /= 1024;
    unitIndex++;
  }
  const sign = value < 0 ? '-' : '';
  return `${sign}${Number(scaled.toFixed(1))} ${BYTE_UNITS[unitIndex]}`;
};

const Y_AXIS_FORMATTERS: Record<YAxisUnit, (value: number) => string> = {
  number: (value) => compactNumber.format(value),
  percent: (value) => `${compactNumber.format(value)}%`,
  bytes: formatBytes,
  ms: (value) => `${compactNumber.format(value)} ms`,
  s: (value) => `${compactNumber.format(value)} s`,
};

interface ChartDatum {
  x: number | string;
  y: number;
}

/** Converts an x value to what the x scale expects; `undefined` when a time value is unparseable. */
const toXValue = (x: string, isTime: boolean): number | string | undefined => {
  if (!isTime) {
    return x;
  }
  const timestamp = Date.parse(x);
  return Number.isNaN(timestamp) ? undefined : timestamp;
};

export interface EvidenceChartProps {
  chart: EvidenceChartSpec;
}

/** Used when no Kibana `dateFormat` setting is available, e.g. outside a Kibana context. */
const FALLBACK_DATE_FORMAT = 'MMM D, YYYY @ HH:mm:ss';

/**
 * The Kibana `dateFormat:tz` time zone and `dateFormat` pattern, so evidence charts render times
 * like every other chart in Kibana. Fall back to the browser time zone and a fixed pattern outside
 * a Kibana context that provides `uiSettings`.
 */
const useChartTimeSettings = (): { timeZone: string; dateFormat: string } => {
  const { uiSettings } = useKibana<{ uiSettings?: IUiSettingsClient }>().services;
  return useMemo(
    () => ({
      timeZone: uiSettings ? getTimeZone(uiSettings) : moment.tz.guess(true),
      dateFormat: uiSettings?.get<string>('dateFormat') || FALLBACK_DATE_FORMAT,
    }),
    [uiSettings]
  );
};

/**
 * Renders the static chart spec an investigation attaches to a piece of evidence. The data points
 * travel with the spec, so the chart looks the same regardless of where the data came from.
 */
export const EvidenceChart: React.FC<EvidenceChartProps> = ({ chart }) => {
  const { euiTheme } = useEuiTheme();
  const baseTheme = useElasticChartsTheme();
  const { timeZone, dateFormat } = useChartTimeSettings();
  const isTime = chart.x_axis.type === 'time';
  // Category bars run left to right with their label on the left, so every bar keeps its label
  // however many there are; side by side, labels that would overlap are dropped.
  const isHorizontal = chart.type === 'bar' && !isTime;
  const yFormatter = Y_AXIS_FORMATTERS[chart.y_axis.unit ?? 'number'];

  const series = useMemo(
    () =>
      chart.series.map((entry, index) => ({
        id: `series-${index}`,
        name: entry.name,
        data: entry.points.reduce<ChartDatum[]>((data, { x, y }) => {
          const xValue = toXValue(x, isTime);
          if (xValue !== undefined && Number.isFinite(y)) {
            data.push({ x: xValue, y });
          }
          return data;
        }, []),
      })),
    [chart.series, isTime]
  );

  const xFormatter = useMemo(() => {
    if (!isTime) {
      return undefined;
    }
    const timestamps = series.flatMap(({ data }) => data.map(({ x }) => x as number));
    return timestamps.length > 0
      ? niceTimeFormatter([Math.min(...timestamps), Math.max(...timestamps)])
      : undefined;
  }, [isTime, series]);

  const { pointAnnotations, rangeAnnotations } = useMemo(() => {
    const points: Array<{ dataValue: number | string; details: string; header: string }> = [];
    const ranges: Array<{
      coordinates: { x0: number | string; x1: number | string };
      details: string;
    }> = [];
    for (const annotation of chart.annotations ?? []) {
      const start = toXValue(annotation.x, isTime);
      if (start === undefined) {
        continue;
      }
      const end = annotation.x_end ? toXValue(annotation.x_end, isTime) : undefined;
      if (end !== undefined) {
        ranges.push({ coordinates: { x0: start, x1: end }, details: annotation.label });
      } else {
        // elastic-charts titles a point annotation's tooltip with `header`, falling back to the
        // raw data value — epoch milliseconds on a time axis.
        const header =
          typeof start === 'number' ? moment.tz(start, timeZone).format(dateFormat) : start;
        points.push({ dataValue: start, details: annotation.label, header });
      }
    }
    return { pointAnnotations: points, rangeAnnotations: ranges };
  }, [chart.annotations, isTime, timeZone, dateFormat]);

  const hasAnnotations = pointAnnotations.length > 0 || rangeAnnotations.length > 0;
  // Point annotation markers are drawn at the start of the x axis side of the plot: above it, or
  // left of it when the bars are horizontal. Reserve room for them there.
  const hasPointAnnotations = pointAnnotations.length > 0;
  const markerSide = isHorizontal ? 'left' : 'top';
  const chartTheme = useMemo(
    () =>
      hasPointAnnotations
        ? {
            chartMargins: {
              ...baseTheme.chartMargins,
              [markerSide]: baseTheme.chartMargins[markerSide] + ANNOTATION_MARKER_MARGIN,
            },
          }
        : undefined,
    [baseTheme.chartMargins, hasPointAnnotations, markerSide]
  );

  const chartHeight = useMemo(() => {
    if (!isHorizontal) {
      return CHART_HEIGHT;
    }
    const categoryCount = new Set(series.flatMap(({ data }) => data.map(({ x }) => x))).size;
    const barsPerCategory = chart.stacked ? 1 : series.length;
    const rowHeight = Math.max(CATEGORY_ROW_HEIGHT, barsPerCategory * GROUPED_BAR_HEIGHT);
    return Math.max(CHART_HEIGHT, categoryCount * rowHeight + VALUE_AXIS_HEIGHT);
  }, [isHorizontal, series, chart.stacked]);

  const xScaleType = isTime ? ScaleType.Time : ScaleType.Ordinal;
  const hasData = series.some(({ data }) => data.length > 0);
  const showLegend = series.length > 1;
  // Series take the theme's palette colors in order, so the legend can be rendered with EUI and
  // wrap freely in a narrow flyout instead of competing with the plot for a fixed height.
  const seriesColors = baseTheme.colors.vizColors;

  return (
    <div data-test-subj="investigationEvidenceChart">
      <EuiText size="xs">
        <strong>{chart.title}</strong>
      </EuiText>
      {hasData && (
        <>
          <EuiSpacer size="xs" />
          <Chart size={{ height: chartHeight }}>
            <Settings
              baseTheme={baseTheme}
              theme={chartTheme}
              showLegend={false}
              rotation={isHorizontal ? 90 : 0}
            />
            <Axis
              id="x"
              position={isHorizontal ? Position.Left : Position.Bottom}
              title={chart.x_axis.label}
              tickFormat={xFormatter}
              style={isHorizontal ? CATEGORY_AXIS_STYLE : undefined}
            />
            <Axis
              id="y"
              position={isHorizontal ? Position.Bottom : Position.Left}
              title={chart.y_axis.label}
              tickFormat={yFormatter}
              ticks={3}
              gridLine={{ visible: true }}
            />
            {series.map(({ id, name, data }, index) =>
              chart.type === 'bar' ? (
                <BarSeries
                  key={id}
                  id={id}
                  name={name}
                  color={seriesColors[index % seriesColors.length]}
                  data={data}
                  xAccessor="x"
                  yAccessors={['y']}
                  xScaleType={xScaleType}
                  yScaleType={ScaleType.Linear}
                  timeZone={timeZone}
                  stackAccessors={chart.stacked ? ['x'] : undefined}
                />
              ) : (
                <LineSeries
                  key={id}
                  id={id}
                  name={name}
                  color={seriesColors[index % seriesColors.length]}
                  data={data}
                  xAccessor="x"
                  yAccessors={['y']}
                  xScaleType={xScaleType}
                  yScaleType={ScaleType.Linear}
                  timeZone={timeZone}
                />
              )
            )}
            {pointAnnotations.length > 0 && (
              <LineAnnotation
                id="evidence-point-annotations"
                domainType={AnnotationDomainType.XDomain}
                dataValues={pointAnnotations}
                marker={<EuiIcon type="dot" color={euiTheme.colors.accent} aria-hidden={true} />}
                markerPosition={isHorizontal ? Position.Left : Position.Top}
                style={{ line: { strokeWidth: 1, stroke: euiTheme.colors.accent, opacity: 1 } }}
              />
            )}
            {rangeAnnotations.length > 0 && (
              <RectAnnotation
                id="evidence-range-annotations"
                dataValues={rangeAnnotations}
                style={{ fill: euiTheme.colors.accent, opacity: 0.1 }}
              />
            )}
          </Chart>
          {(showLegend || hasAnnotations) && (
            <EuiFlexGroup
              gutterSize="s"
              wrap
              css={css`
                margin-top: ${euiTheme.size.s};
              `}
              responsive={false}
              data-test-subj="investigationEvidenceChartLegend"
            >
              {showLegend &&
                series.map(({ id, name }, index) => (
                  <EuiFlexItem key={id} grow={false}>
                    <EuiHealth color={seriesColors[index % seriesColors.length]} textSize="xs">
                      {name}
                    </EuiHealth>
                  </EuiFlexItem>
                ))}
              {pointAnnotations.map(({ details }, index) => (
                <EuiFlexItem
                  key={`point-${index}`}
                  grow={false}
                  data-test-subj="investigationEvidenceChartAnnotation"
                >
                  <EuiHealth color={euiTheme.colors.accent} textSize="xs">
                    {details}
                  </EuiHealth>
                </EuiFlexItem>
              ))}
              {rangeAnnotations.map(({ details }, index) => (
                <EuiFlexItem
                  key={`range-${index}`}
                  grow={false}
                  data-test-subj="investigationEvidenceChartAnnotation"
                >
                  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiIcon
                        type="stop"
                        size="s"
                        color={euiTheme.colors.accent}
                        aria-hidden={true}
                      />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText size="xs">{details}</EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              ))}
            </EuiFlexGroup>
          )}
        </>
      )}
    </div>
  );
};
