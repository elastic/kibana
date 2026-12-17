/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import {
  AreaSeries,
  Axis,
  BarSeries,
  Chart,
  CurveType,
  Position,
  ScaleType,
  Settings,
  Tooltip,
} from '@elastic/charts';
import {
  EuiButtonGroup,
  EuiSelect,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import {
  DEFAULT_OVERVIEW_PERCENTILE,
  OVERVIEW_PERCENTILES,
} from '../../../../../common/overview_filters';
import type { OverviewPercentile } from '../../../../../common/overview_filters';
import { formatApdexThreshold } from '../../../../../common/apdex';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { OverviewTrendPoint } from '../../../../../common/types/overview';
import { ChartArea } from '../../../../components/chart_area';
import { OpenInDiscoverButton } from '../../../../components/open_in_discover_button';
import { PartialBucketsEndzones } from '../../../../components/partial_buckets_endzones';
import { getTimeChartXDomain, type TimeChartXDomain } from '../../../../utils/histogram_interval';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { usePersistedChoice } from '../../../../hooks/use_persisted_choice';
import { useFormatters } from '../../../../hooks/use_formatters';
import { loadTimeLabel, PAGE_LOADS_LABEL } from '../../../../labels';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../../utils/brush_time_range';
import { formatDurationMs } from '../../../../utils/format_duration';
import type { OverviewDiscoverHrefs } from '../hooks/use_overview_discover_hrefs';

const CHART_HEIGHT = 128;

const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };

const AREA_STYLE = { area: { opacity: 0.18 }, point: { visible: 'never' as const } };

const CHART_TYPE_STORAGE_KEY = 'xpack.digitalExperience.overview.trendChartType';

const TRENDS_TITLE = i18n.translate('xpack.digitalExperience.overview.trends.title', {
  defaultMessage: 'Trends',
});

const TRENDS_SUBTITLE = i18n.translate(
  'xpack.digitalExperience.overview.trends.subtitleDescription',
  {
    defaultMessage: 'Page loads and their load time over the selected range',
  }
);

const ESTIMATED_TRENDS_SUBTITLE = i18n.translate(
  'xpack.digitalExperience.overview.trends.estimateDescription',
  { defaultMessage: 'Page loads and load times include estimates based on session start times.' }
);

const PAGE_LOADS_HINT = i18n.translate('xpack.digitalExperience.overview.trends.pageLoadsHint', {
  defaultMessage:
    'Full page loads in each interval of the time range; in-app navigations are not counted. The figure beside the label is the total.',
});

const LOAD_TIME_HINT = i18n.translate('xpack.digitalExperience.overview.trends.loadTimeHint', {
  defaultMessage:
    'The selected percentile of the load event end of the page loads in each interval. Page loads that reported no load event do not contribute. The figure beside the label is over the whole range.',
});

const SESSION_APDEX_HINT = i18n.translate(
  'xpack.digitalExperience.overview.trends.sessionApdexHint',
  {
    defaultMessage:
      'The Session Apdex of the sessions that started in each interval: the share rated good, plus half the share rated tolerating.',
  }
);

const NO_SESSION_APDEX = i18n.translate(
  'xpack.digitalExperience.overview.trends.noSessionApdexDescription',
  {
    defaultMessage:
      "No Session Apdex to chart: it needs the session summaries, which a page filter or a query doesn't use, and each interval must be wide enough, with summaries covering it. The score above can still be rated.",
  }
);

const sessionApdexLabel = (thresholdMs: number | undefined) =>
  thresholdMs === undefined
    ? i18n.translate('xpack.digitalExperience.overview.trends.sessionApdexLabel', {
        defaultMessage: 'Session Apdex',
      })
    : i18n.translate('xpack.digitalExperience.overview.trends.sessionApdexTargetLabel', {
        defaultMessage: 'Session Apdex (T = {threshold})',
        values: { threshold: formatApdexThreshold(thresholdMs) },
      });

const SCORE_Y_DOMAIN = { min: 0, max: 1 };

/** Scores always show two decimals, e.g. "0.80". */
const SCORE_DECIMALS = 2;

const NO_PAGE_LOADS = i18n.translate('xpack.digitalExperience.overview.trends.noDataDescription', {
  defaultMessage: 'No page loads in the selected time range',
});

const NO_LOAD_TIMES = i18n.translate(
  'xpack.digitalExperience.overview.trends.noLoadTimesDescription',
  {
    defaultMessage: 'No page load reported a load time in the selected time range',
  }
);

const CHART_TYPE_LEGEND = i18n.translate(
  'xpack.digitalExperience.overview.trends.chartTypeLegendLabel',
  { defaultMessage: 'Trend chart type' }
);

const PERCENTILE_LABEL = i18n.translate('xpack.digitalExperience.overview.trends.percentileLabel', {
  defaultMessage: 'Load time percentile',
});

const PERCENTILE_PREPEND = i18n.translate(
  'xpack.digitalExperience.overview.trends.percentilePrepend',
  { defaultMessage: 'Percentile' }
);

const PERCENTILE_OPTIONS = OVERVIEW_PERCENTILES.map((percentile) => ({
  value: percentile,
  text: `p${percentile}`,
}));

const toPercentile = (value: string): OverviewPercentile =>
  OVERVIEW_PERCENTILES.find((percentile) => String(percentile) === value) ??
  DEFAULT_OVERVIEW_PERCENTILE;

const TREND_CHART_TYPES = ['area', 'bar'] as const;

type TrendChartType = (typeof TREND_CHART_TYPES)[number];

const CHART_TYPE_OPTIONS: Array<{ id: TrendChartType; label: string; iconType: string }> = [
  {
    id: 'area',
    label: i18n.translate('xpack.digitalExperience.overview.trends.areaChartButtonLabel', {
      defaultMessage: 'Area',
    }),
    iconType: 'chartArea',
  },
  {
    id: 'bar',
    label: i18n.translate('xpack.digitalExperience.overview.trends.barChartButtonLabel', {
      defaultMessage: 'Bar',
    }),
    iconType: 'chartBarVertical',
  },
];

/** One metric over the time range, as areas or bars on the shared time axis. */
function TrendChart({
  points,
  metric,
  name,
  color,
  formatValue,
  yDomain,
  chartType,
  xDomain,
  onTimeRangeSelect,
}: {
  points: OverviewTrendPoint[];
  metric: 'pageLoads' | 'loadTimePercentileMs' | 'experienceScore';
  name: string;
  color: string;
  formatValue: (value: number) => string;
  /** Fixes the value axis, e.g. 0 to 1 for the Session Apdex. */
  yDomain?: { min: number; max: number };
  chartType: TrendChartType;
  xDomain: TimeChartXDomain | undefined;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const baseTheme = useElasticChartsTheme();
  const { formatDate, timeZone } = useFormatters();

  const seriesProps = {
    id: metric,
    name,
    color,
    xScaleType: ScaleType.Time,
    yScaleType: ScaleType.Linear,
    xAccessor: 'timestamp',
    yAccessors: [metric],
    data: points,
    timeZone,
  };

  return (
    <Chart size={{ height: '100%' }}>
      <Settings
        baseTheme={baseTheme}
        showLegend={false}
        locale={i18n.getLocale()}
        onBrushEnd={onBrushTimeRange(onTimeRangeSelect)}
        xDomain={xDomain}
      />
      <Tooltip headerFormatter={({ value }) => formatDate(value)} />
      <PartialBucketsEndzones xDomain={xDomain} />
      <Axis id="time" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
      <Axis
        id={`${metric}Axis`}
        position={Position.Left}
        gridLine={{ visible: true }}
        ticks={2}
        domain={yDomain}
        style={HIDDEN_AXIS_LINES}
        tickFormat={formatValue}
      />
      {/* A bucket without a value, e.g. without a timed page load, leaves a gap. */}
      {chartType === 'bar' ? (
        <BarSeries {...seriesProps} enableHistogramMode />
      ) : (
        <AreaSeries
          {...seriesProps}
          curve={CurveType.CURVE_MONOTONE_X}
          areaSeriesStyle={AREA_STYLE}
        />
      )}
    </Chart>
  );
}

/** One metric of the Trends panel: its label and value over the range, above its chart. */
export function TrendRow({
  label,
  hint,
  discoverHref,
  value,
  isLoading,
  hasData,
  emptyMessage,
  children,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  /** How the metric is calculated. */
  hint: string;
  /** Opens the events behind the metric in Discover. */
  discoverHref: string | undefined;
  /** The metric over the whole range, when it has a figure to show. */
  value?: ReactNode;
  isLoading: boolean;
  hasData: boolean;
  emptyMessage: string;
  children: ReactNode;
  'data-test-subj': string;
}) {
  return (
    // A column of its own: the rows share the height of the panel, which is as tall as the panel
    // of the Core Web Vitals beside it, instead of leaving it empty under the charts.
    <div
      data-test-subj={dataTestSubj}
      css={{ display: 'flex', flexDirection: 'column', flex: '1 1 0' }}
    >
      <EuiFlexGroup css={{ flexGrow: 0 }} alignItems="baseline" gutterSize="s" responsive={false}>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiIconTip
            content={hint}
            type="info"
            size="s"
            iconProps={{ 'data-test-subj': `${dataTestSubj}Hint` }}
          />
        </EuiFlexItem>
        {discoverHref && (
          <EuiFlexItem grow={false}>
            <OpenInDiscoverButton
              href={discoverHref}
              tileLabel={label}
              ebtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.DISCOVER_LINK}
              data-test-subj={`${dataTestSubj}Discover`}
            />
          </EuiFlexItem>
        )}
        {!isLoading && value !== undefined && (
          <EuiFlexItem grow={false}>
            <EuiText size="m">
              <strong>{value}</strong>
            </EuiText>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <ChartArea
        grow
        height={CHART_HEIGHT}
        isLoading={isLoading}
        hasData={hasData}
        emptyMessage={emptyMessage}
      >
        {children}
      </ChartArea>
    </div>
  );
}

/**
 * Page loads and their load time over the time range, on the buckets the route returns, so both
 * charts line up; dragging over either of them selects a narrower range.
 */
export function OverviewTrends({
  points,
  trendFromSummaries,
  histogram,
  pageLoads,
  loadTimePercentileMs,
  apdexThresholdMs,
  percentile,
  onPercentileChange,
  discoverHrefs,
  isLoading,
  onTimeRangeSelect,
  children,
}: {
  points: OverviewTrendPoint[];
  trendFromSummaries?: boolean;
  /** The buckets of the points; `undefined` until the first response. */
  histogram: HistogramBuckets | undefined;
  /** The page loads of the whole range, the sum of the points. */
  pageLoads: number;
  /** The load time of the whole range, which the points' percentiles do not add up to. */
  loadTimePercentileMs: number | null;
  /** The Apdex target T the points' sessions are rated with, named in the row's label. */
  apdexThresholdMs?: number;
  /** The percentile of the load time and its trend. */
  percentile: OverviewPercentile;
  onPercentileChange: (percentile: OverviewPercentile) => void;
  /** Where each metric opens its events in Discover. */
  discoverHrefs: OverviewDiscoverHrefs;
  isLoading: boolean;
  onTimeRangeSelect: TimeRangeSelect;
  /** More rows under the load time, e.g. a chart with a query of its own. */
  children?: ReactNode;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatDecimal, timeZone } = useFormatters();
  // The chart type the user last picked, kept across visits; areas by default.
  const [chartType, setChartType] = usePersistedChoice(
    CHART_TYPE_STORAGE_KEY,
    TREND_CHART_TYPES,
    'area'
  );

  const hasPageLoads = points.some((point) => point.pageLoads > 0);
  const hasLoadTimes = points.some((point) => point.loadTimePercentileMs !== null);
  const hasExperienceScore = points.some((point) => point.experienceScore !== null);

  // Both charts span the whole time range, whatever each one has data for.
  const xDomain = getTimeChartXDomain({
    points,
    histogram,
    timeZone,
    hasBars: chartType === 'bar',
  });

  const chartProps = { points, chartType, xDomain, onTimeRangeSelect };

  return (
    <EuiPanel
      hasBorder
      data-test-subj="digitalExperienceOverviewTrends"
      css={{ display: 'flex', flexDirection: 'column' }}
    >
      {/* A flex group grows by default, which in the panel's column would take room from the charts. */}
      <EuiFlexGroup
        css={{ flexGrow: 0 }}
        alignItems="flexStart"
        justifyContent="spaceBetween"
        gutterSize="s"
      >
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h2>{TRENDS_TITLE}</h2>
          </EuiTitle>
          <EuiText size="xs" color="subdued">
            {trendFromSummaries ? ESTIMATED_TRENDS_SUBTITLE : TRENDS_SUBTITLE}
          </EuiText>
        </EuiFlexItem>
        {/* Wide enough for the label of the select, which it would otherwise cut short. */}
        <EuiFlexItem grow={false} css={{ minInlineSize: '11rem' }}>
          <EuiSelect
            compressed
            prepend={PERCENTILE_PREPEND}
            aria-label={PERCENTILE_LABEL}
            options={PERCENTILE_OPTIONS}
            value={percentile}
            onChange={(event) => onPercentileChange(toPercentile(event.target.value))}
            data-test-subj="digitalExperienceOverviewPercentile"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PERCENTILE,
            })}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            data-test-subj="digitalExperienceOverviewTrendChartType"
            legend={CHART_TYPE_LEGEND}
            type="single"
            buttonSize="compressed"
            isIconOnly
            options={CHART_TYPE_OPTIONS}
            idSelected={chartType}
            onChange={setChartType}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      <TrendRow
        data-test-subj="digitalExperienceOverviewPageLoadsTrend"
        label={PAGE_LOADS_LABEL}
        hint={PAGE_LOADS_HINT}
        discoverHref={discoverHrefs.pageLoads}
        value={formatNumber(pageLoads)}
        isLoading={isLoading}
        hasData={hasPageLoads}
        emptyMessage={NO_PAGE_LOADS}
      >
        <TrendChart
          {...chartProps}
          metric="pageLoads"
          name={PAGE_LOADS_LABEL}
          color={euiTheme.colors.vis.euiColorVis0}
          formatValue={formatNumber}
        />
      </TrendRow>
      <EuiSpacer size="s" />
      <TrendRow
        data-test-subj="digitalExperienceOverviewLoadTimeTrend"
        label={loadTimeLabel(percentile)}
        hint={LOAD_TIME_HINT}
        discoverHref={discoverHrefs.loadTime}
        value={
          loadTimePercentileMs === null ? (
            <EmptyCellValue />
          ) : (
            formatDurationMs(loadTimePercentileMs)
          )
        }
        isLoading={isLoading}
        hasData={hasLoadTimes}
        emptyMessage={hasPageLoads ? NO_LOAD_TIMES : NO_PAGE_LOADS}
      >
        <TrendChart
          {...chartProps}
          metric="loadTimePercentileMs"
          name={loadTimeLabel(percentile)}
          color={euiTheme.colors.vis.euiColorVis1}
          formatValue={formatDurationMs}
        />
      </TrendRow>
      <EuiSpacer size="s" />
      <TrendRow
        data-test-subj="digitalExperienceOverviewExperienceScoreTrend"
        label={sessionApdexLabel(apdexThresholdMs)}
        hint={SESSION_APDEX_HINT}
        discoverHref={undefined}
        isLoading={isLoading}
        hasData={hasExperienceScore}
        emptyMessage={hasPageLoads ? NO_SESSION_APDEX : NO_PAGE_LOADS}
      >
        <TrendChart
          {...chartProps}
          metric="experienceScore"
          name={sessionApdexLabel(apdexThresholdMs)}
          color={euiTheme.colors.vis.euiColorVis2}
          formatValue={(value: number) => formatDecimal(value, SCORE_DECIMALS)}
          yDomain={SCORE_Y_DOMAIN}
        />
      </TrendRow>
      {children}
    </EuiPanel>
  );
}
