/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  Axis,
  Chart,
  LineSeries,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  niceTimeFormatter,
} from '@elastic/charts';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSkeletonRectangle,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { groupBy, sortBy } from 'lodash';
import type {
  VersionTrendPoint,
  VersionTrendsResponse,
} from '../../../../../common/types/versions';
import { JS_ERRORS_PER_PAGE_LOAD_LABEL } from '../../../../labels';
import { formatVital } from '../../../../utils/web_vitals';
import { VERSION_METRIC_LABELS } from '../utils/version_metrics';

const CHART_HEIGHT = 160;
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };

const TRENDS_TITLE = i18n.translate('xpack.digitalExperience.overview.versions.trends.title', {
  defaultMessage: 'Over time',
});

const OTHER_VERSIONS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.versions.trends.otherVersions',
  { defaultMessage: 'Other versions' }
);

const ERROR_TITLE = i18n.translate('xpack.digitalExperience.overview.versions.trends.errorTitle', {
  defaultMessage: 'Could not load the trends',
});

const RETRY_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.trends.retry', {
  defaultMessage: 'Try again',
});

const NO_DATA_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.trends.noData', {
  defaultMessage: 'No data in the time range',
});

/** How a version's line is drawn: the compared one leads, the baseline follows, the rest recede. */
type Role = 'selected' | 'baseline' | 'other';

const ROLE_ORDER: Record<Role, number> = { other: 0, baseline: 1, selected: 2 };

interface TrendChartProps {
  title: string;
  points: VersionTrendPoint[];
  roleOf: (version: string) => Role;
  colors: Record<Role, string>;
  formatValue: (value: number) => string;
  xDomain: { min: number; max: number };
  testId: string;
}

function TrendChart({
  title,
  points,
  roleOf,
  colors,
  formatValue,
  xDomain,
  testId,
}: TrendChartProps) {
  const chartTheme = useElasticChartsTheme();
  // Drawn in role order, so the compared version's line stays on top of the others
  const series = sortBy(
    Object.entries(groupBy(points, 'version')),
    ([version]) => ROLE_ORDER[roleOf(version)]
  );
  const timeFormatter = useMemo(() => niceTimeFormatter([xDomain.min, xDomain.max]), [xDomain]);
  // Scaled to the compared lines, so a version with a few sessions and wild swings, drawn in grey,
  // can run off the top rather than flatten them
  const comparedMax = Math.max(
    0,
    ...points.filter(({ version }) => roleOf(version) !== 'other').map(({ value }) => value)
  );
  const yDomain = comparedMax > 0 ? { min: 0, max: comparedMax * 1.1 } : undefined;

  return (
    <div data-test-subj={testId}>
      <EuiTitle size="xxxs">
        <h4>{title}</h4>
      </EuiTitle>
      {series.length === 0 ? (
        <EuiText size="xs" color="subdued" css={{ height: CHART_HEIGHT }}>
          <p>{NO_DATA_LABEL}</p>
        </EuiText>
      ) : (
        <div css={{ height: CHART_HEIGHT }}>
          <Chart>
            <Settings
              baseTheme={chartTheme}
              showLegend={false}
              xDomain={xDomain}
              locale={i18n.getLocale()}
            />
            <Tooltip headerFormatter={({ value }) => timeFormatter(value)} />
            <Axis
              id="time"
              position={Position.Bottom}
              tickFormat={timeFormatter}
              style={HIDDEN_AXIS_LINES}
            />
            <Axis
              id="value"
              position={Position.Left}
              domain={yDomain}
              tickFormat={formatValue}
              ticks={3}
              gridLine={GRID_LINE}
              style={HIDDEN_AXIS_LINES}
            />
            {series.map(([version, versionPoints]) => {
              const role = roleOf(version);
              return (
                <LineSeries
                  key={version}
                  id={version}
                  name={version}
                  xScaleType={ScaleType.Time}
                  yScaleType={ScaleType.Linear}
                  xAccessor="time"
                  yAccessors={['value']}
                  data={sortBy(versionPoints, 'time')}
                  color={colors[role]}
                  tickFormat={formatValue}
                  lineSeriesStyle={{
                    line: {
                      strokeWidth: role === 'other' ? 1 : 2,
                      opacity: role === 'other' ? 0.6 : 1,
                    },
                    point: { visible: 'never' },
                  }}
                />
              );
            })}
          </Chart>
        </div>
      )}
    </div>
  );
}

/**
 * LCP and JS errors per page load of the versions over the time range: the compared version and
 * its baseline in color, the other versions in grey, so a release's takeover reads as the lines
 * changing places.
 */
export function VersionTrendCharts({
  trends,
  isLoading,
  error,
  onRetry,
  version,
  baselineVersions,
  baselineLabel,
}: {
  trends: VersionTrendsResponse | undefined;
  isLoading: boolean;
  /** Only the charts fail with it: the comparison above them stands. */
  error?: Error;
  onRetry?: () => void;
  version: string;
  /** The versions the comparison is against, drawn in the baseline's color. */
  baselineVersions: readonly string[];
  baselineLabel: string;
}) {
  const { euiTheme } = useEuiTheme();
  const colors: Record<Role, string> = {
    selected: euiTheme.colors.vis.euiColorVis0,
    // A hue apart from the selected one: each palette color is followed by its light variant
    baseline: euiTheme.colors.vis.euiColorVis4,
    other: euiTheme.colors.vis.euiColorVisGrey2,
  };
  const baselineSet = new Set(baselineVersions);
  const roleOf = (candidate: string): Role =>
    candidate === version ? 'selected' : baselineSet.has(candidate) ? 'baseline' : 'other';
  const xDomain = trends
    ? { min: trends.histogram.start, max: trends.histogram.end }
    : { min: 0, max: 0 };
  const hasOthers = trends
    ? [...trends.lcp, ...trends.jsErrorsPerLoad].some((point) => roleOf(point.version) === 'other')
    : false;

  const legend = [
    { role: 'selected' as const, label: version },
    { role: 'baseline' as const, label: baselineLabel },
    ...(hasOthers ? [{ role: 'other' as const, label: OTHER_VERSIONS_LABEL }] : []),
  ];

  return (
    <div data-test-subj="digitalExperienceOverviewVersionTrends">
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>{TRENDS_TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        {legend.map(({ role, label }) => (
          <EuiFlexItem grow={false} key={role}>
            <EuiText
              size="xs"
              data-test-subj={`digitalExperienceOverviewVersionTrendsLegend-${role}`}
            >
              <span
                aria-hidden
                css={{
                  display: 'inline-block',
                  width: 10,
                  height: 3,
                  marginRight: 6,
                  verticalAlign: 'middle',
                  backgroundColor: colors[role],
                }}
              />
              {label}
            </EuiText>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      {error && !trends ? (
        <KbnWarningCallout
          size="s"
          title={ERROR_TITLE}
          text={
            onRetry ? (
              <p>
                <EuiLink
                  onClick={onRetry}
                  data-test-subj="digitalExperienceOverviewVersionTrendsRetry"
                >
                  {RETRY_LABEL}
                </EuiLink>
              </p>
            ) : undefined
          }
          data-test-subj="digitalExperienceOverviewVersionTrendsError"
        />
      ) : isLoading && !trends ? (
        <EuiSkeletonRectangle width="100%" height={CHART_HEIGHT} />
      ) : trends ? (
        <EuiFlexGroup gutterSize="l" wrap>
          <EuiFlexItem css={{ minWidth: 280 }}>
            <TrendChart
              title={VERSION_METRIC_LABELS.lcp}
              points={trends.lcp}
              roleOf={roleOf}
              colors={colors}
              formatValue={(value) => formatVital('lcp', value)}
              xDomain={xDomain}
              testId="digitalExperienceOverviewVersionTrend-lcp"
            />
          </EuiFlexItem>
          <EuiFlexItem css={{ minWidth: 280 }}>
            <TrendChart
              title={JS_ERRORS_PER_PAGE_LOAD_LABEL}
              points={trends.jsErrorsPerLoad}
              roleOf={roleOf}
              colors={colors}
              formatValue={(value) => value.toFixed(2)}
              xDomain={xDomain}
              testId="digitalExperienceOverviewVersionTrend-jsErrorsPerLoad"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
    </div>
  );
}
