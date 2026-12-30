/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { Axis, BarSeries, Chart, Position, ScaleType, Settings, Tooltip } from '@elastic/charts';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { SessionsHistogramResponse } from '../../../../common/sessions';
import { ChartArea } from '../../../components/chart_area';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useFormatters } from '../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../utils/brush_time_range';
import type { IssueTile } from '../../../utils/sessions_kpi_changes';

const CHART_HEIGHT = 96;

const ISSUE_LABELS: Record<IssueTile, string> = {
  jsErrors: i18n.translate('xpack.digitalExperience.sessions.chart.jsErrors', {
    defaultMessage: 'JS errors',
  }),
  failedRequests: i18n.translate('xpack.digitalExperience.sessions.chart.failedRequests', {
    defaultMessage: 'failed requests',
  }),
  frustration: i18n.translate('xpack.digitalExperience.sessions.chart.frustrationSignals', {
    defaultMessage: 'frustration signals',
  }),
};

const issueList = new Intl.ListFormat(i18n.getLocale(), { type: 'conjunction' });

const OTHER_LABEL = i18n.translate('xpack.digitalExperience.sessions.chart.otherSessionsLabel', {
  defaultMessage: 'Other sessions',
});

const TITLE = i18n.translate('xpack.digitalExperience.sessions.chart.title', {
  defaultMessage: 'Sessions over time',
});

const HINT = i18n.translate('xpack.digitalExperience.sessions.chart.hint', {
  defaultMessage: 'Drag across the bars to zoom in',
});

const intervalLabel = (intervalMs: number): string => {
  const seconds = intervalMs / 1000;
  if (seconds < 60) {
    return i18n.translate('xpack.digitalExperience.sessions.chart.secondsBuckets', {
      defaultMessage: '{count} s buckets',
      values: { count: seconds },
    });
  }
  if (seconds < 3600) {
    return i18n.translate('xpack.digitalExperience.sessions.chart.minutesBuckets', {
      defaultMessage: '{count} min buckets',
      values: { count: seconds / 60 },
    });
  }
  if (seconds < 86400) {
    return i18n.translate('xpack.digitalExperience.sessions.chart.hoursBuckets', {
      defaultMessage: '{count} h buckets',
      values: { count: seconds / 3600 },
    });
  }
  return i18n.translate('xpack.digitalExperience.sessions.chart.daysBuckets', {
    defaultMessage: '{count} d buckets',
    values: { count: seconds / 86400 },
  });
};

/** The legend's label of the sessions with issues: the selected ones, else all that count. */
export const issueLegendLabel = <TIssue extends string>(
  selected: readonly TIssue[],
  labels: Record<TIssue, string>,
  defaultLabel: string
): string =>
  selected.length
    ? i18n.translate('xpack.digitalExperience.sessions.chart.matchingIssues', {
        defaultMessage: 'With {issues}',
        values: { issues: issueList.format(selected.map((issue) => labels[issue])) },
      })
    : defaultLabel;

interface SessionsOverTimeChartProps {
  histogram: SessionsHistogramResponse | undefined;
  /** What the legend calls the sessions with issues, e.g. `issueLegendLabel`'s. */
  issueLabel: string;
  isLoading: boolean;
  /** Why the chart could not be read: it shows that, and not an empty chart. */
  error?: Error;
  onRetry: () => void;
  isCollapsed: boolean;
  onToggle: () => void;
  onTimeRangeSelect: TimeRangeSelect;
  /** Names the chart and its parts for tests, as `{name}Toggle`, `{name}Legend` and so on. */
  'data-test-subj'?: string;
}

/**
 * The sessions of a list over time, those with issues apart from the others, which a brush on the
 * bars zooms. The web and mobile Sessions tabs both show it, with their own issues.
 */
export function SessionsOverTimeChart({
  histogram,
  issueLabel,
  isLoading,
  error,
  onRetry,
  isCollapsed,
  onToggle,
  onTimeRangeSelect,
  'data-test-subj': dataTestSubj = 'digitalExperienceSessionsChart',
}: SessionsOverTimeChartProps) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, timeZone } = useFormatters();

  const data = useMemo(
    () =>
      (histogram?.buckets ?? []).map(({ timestamp, sessions, withIssues }) => ({
        timestamp,
        withIssues,
        other: Math.max(0, sessions - withIssues),
      })),
    [histogram]
  );
  const xDomain = useMemo(
    () =>
      histogram && data.length > 0
        ? {
            min: data[0].timestamp,
            max: data[data.length - 1].timestamp,
            minInterval: histogram.intervalMs,
          }
        : undefined,
    [histogram, data]
  );
  const hasFailed = Boolean(error) && !isLoading;
  const hasSessions = data.some(({ withIssues, other }) => withIssues + other > 0);

  const seriesProps = {
    xScaleType: ScaleType.Time,
    yScaleType: ScaleType.Linear,
    xAccessor: 'timestamp',
    stackAccessors: ['timestamp'],
    data,
    timeZone,
    enableHistogramMode: true,
  };

  return (
    <EuiPanel hasBorder paddingSize="s" data-test-subj={dataTestSubj}>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            iconType={isCollapsed ? 'chevronSingleRight' : 'chevronSingleDown'}
            onClick={onToggle}
            aria-expanded={!isCollapsed}
            data-test-subj={`${dataTestSubj}Toggle`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_SESSIONS_CHART,
              element: SESSIONS_EBT_ELEMENTS.CHART_TOGGLE,
            })}
          >
            {TITLE}
            {histogram ? ` · ${intervalLabel(histogram.intervalMs)}` : ''}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem />
        {!isCollapsed && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}Legend`}>
              <span css={{ color: euiTheme.colors.danger }}>■</span> {issueLabel}{' '}
              <span css={{ color: euiTheme.colors.mediumShade }}>■</span> {OTHER_LABEL}
            </EuiText>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {!isCollapsed && hasFailed && (
        <EuiFlexGroup
          alignItems="center"
          justifyContent="center"
          gutterSize="s"
          responsive={false}
          css={{ blockSize: CHART_HEIGHT }}
          data-test-subj={`${dataTestSubj}Error`}
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="danger">
              {i18n.translate('xpack.digitalExperience.sessions.chart.error', {
                defaultMessage: 'The chart could not be loaded.',
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="refresh"
              onClick={onRetry}
              data-test-subj={`${dataTestSubj}Retry`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RETRY_LOAD,
                element: SESSIONS_EBT_ELEMENTS.CHART_RETRY,
              })}
            >
              {i18n.translate('xpack.digitalExperience.sessions.chart.retry', {
                defaultMessage: 'Try again',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      {!isCollapsed && !hasFailed && (
        <>
          <ChartArea
            height={CHART_HEIGHT}
            isLoading={isLoading}
            hasData={hasSessions}
            emptyMessage={i18n.translate('xpack.digitalExperience.sessions.chart.empty', {
              defaultMessage: 'No sessions in this time range',
            })}
            loadingLabel={TITLE}
            data-test-subj={`${dataTestSubj}Area`}
          >
            <Chart size={{ height: '100%' }}>
              <Settings
                baseTheme={baseTheme}
                showLegend={false}
                locale={i18n.getLocale()}
                onBrushEnd={onBrushTimeRange(onTimeRangeSelect)}
                xDomain={xDomain}
              />
              <Tooltip headerFormatter={({ value }) => formatDate(value)} />
              <Axis
                id="time"
                position={Position.Bottom}
                style={{ tickLine: { visible: false }, axisLine: { visible: false } }}
              />
              <Axis id="count" position={Position.Left} hide />
              <BarSeries
                {...seriesProps}
                id="withIssues"
                name={issueLabel}
                yAccessors={['withIssues']}
                color={euiTheme.colors.danger}
              />
              <BarSeries
                {...seriesProps}
                id="other"
                name={OTHER_LABEL}
                yAccessors={['other']}
                color={euiTheme.colors.mediumShade}
              />
            </Chart>
          </ChartArea>
          <EuiText size="xs" color="subdued">
            {HINT}
          </EuiText>
        </>
      )}
    </EuiPanel>
  );
}

/** `SessionsOverTimeChart` of the web Sessions tab, whose issues are JS errors, failed requests and frustration. */
export function SessionsHistogram({
  selected,
  ...chart
}: Omit<SessionsOverTimeChartProps, 'issueLabel' | 'data-test-subj'> & {
  selected: readonly IssueTile[];
}) {
  return (
    <SessionsOverTimeChart
      {...chart}
      issueLabel={issueLegendLabel(
        selected,
        ISSUE_LABELS,
        i18n.translate('xpack.digitalExperience.sessions.chart.defaultIssues', {
          defaultMessage: 'With JS errors or failed requests',
        })
      )}
    />
  );
}
