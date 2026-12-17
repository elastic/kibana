/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { Axis, BarSeries, Chart, Position, ScaleType, Settings } from '@elastic/charts';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import type { MobileSessionsHistogramResponse } from '../../../../../common/mobile/sessions';
import { ChartArea } from '../../../../components/chart_area';
import { useFormatters } from '../../../../hooks/use_formatters';
import { onBrushTimeRange, type TimeRangeSelect } from '../../../../utils/brush_time_range';
import type { MobileSessionIssueFilter } from '../hooks/use_mobile_sessions_query';

const CHART_HEIGHT = 96;

const ISSUE_LABELS: Record<MobileSessionIssueFilter, string> = {
  crashes: i18n.translate('xpack.digitalExperience.mobileSessions.chart.crashes', {
    defaultMessage: 'crashes',
  }),
  freezes: i18n.translate('xpack.digitalExperience.mobileSessions.chart.freezes', {
    defaultMessage: 'ANRs or hangs',
  }),
  errors: i18n.translate('xpack.digitalExperience.mobileSessions.chart.errors', {
    defaultMessage: 'errors',
  }),
  failedRequests: i18n.translate('xpack.digitalExperience.mobileSessions.chart.failedRequests', {
    defaultMessage: 'failed requests',
  }),
};

const issueList = new Intl.ListFormat(i18n.getLocale(), { type: 'conjunction' });

const OTHER_LABEL = i18n.translate('xpack.digitalExperience.mobileSessions.chart.otherLabel', {
  defaultMessage: 'Other sessions',
});

const intervalLabel = (intervalMs: number): string => {
  const seconds = intervalMs / 1000;
  if (seconds < 60) {
    return i18n.translate('xpack.digitalExperience.mobileSessions.chart.secondsBuckets', {
      defaultMessage: '{count} s buckets',
      values: { count: seconds },
    });
  }
  if (seconds < 3600) {
    return i18n.translate('xpack.digitalExperience.mobileSessions.chart.minutesBuckets', {
      defaultMessage: '{count} min buckets',
      values: { count: seconds / 60 },
    });
  }
  if (seconds < 86400) {
    return i18n.translate('xpack.digitalExperience.mobileSessions.chart.hoursBuckets', {
      defaultMessage: '{count} h buckets',
      values: { count: seconds / 3600 },
    });
  }
  return i18n.translate('xpack.digitalExperience.mobileSessions.chart.daysBuckets', {
    defaultMessage: '{count} d buckets',
    values: { count: seconds / 86400 },
  });
};

export function MobileSessionsHistogram({
  histogram,
  selected,
  isLoading,
  error,
  onRetry,
  isCollapsed,
  onToggle,
  onTimeRangeSelect,
}: {
  histogram: MobileSessionsHistogramResponse | undefined;
  selected: readonly MobileSessionIssueFilter[];
  isLoading: boolean;
  error?: Error;
  onRetry: () => void;
  isCollapsed: boolean;
  onToggle: () => void;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, timeZone } = useFormatters();

  const issueLabel = selected.length
    ? i18n.translate('xpack.digitalExperience.mobileSessions.chart.matchingIssues', {
        defaultMessage: 'With {issues}',
        values: { issues: issueList.format(selected.map((issue) => ISSUE_LABELS[issue])) },
      })
    : i18n.translate('xpack.digitalExperience.mobileSessions.chart.defaultIssues', {
        defaultMessage: 'With crashes, ANR/hangs, errors, or failed requests',
      });

  const data = useMemo(
    () =>
      (histogram?.buckets ?? []).map(({ timestamp, sessions, withIssues }) => ({
        timestamp,
        withIssues,
        other: Math.max(0, sessions - withIssues),
      })),
    [histogram]
  );

  const hasFailed = Boolean(error) && !isLoading;
  const hasSessions = data.some(({ withIssues, other }) => withIssues > 0 || other > 0);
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
    <EuiPanel
      paddingSize="s"
      hasBorder
      hasShadow={false}
      data-test-subj="digitalExperienceMobileSessionsHistogram"
    >
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            iconType={isCollapsed ? 'chevronSingleRight' : 'chevronSingleDown'}
            onClick={onToggle}
            aria-expanded={!isCollapsed}
            data-test-subj="digitalExperienceMobileSessionsHistogramToggle"
          >
            {i18n.translate('xpack.digitalExperience.mobileSessions.chart.title', {
              defaultMessage: 'Sessions over time',
            })}
            {histogram ? ` · ${intervalLabel(histogram.intervalMs)}` : ''}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem />
        {!isCollapsed && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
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
          data-test-subj="digitalExperienceMobileSessionsHistogramError"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="danger">
              {i18n.translate('xpack.digitalExperience.mobileSessions.chart.error', {
                defaultMessage: 'The chart could not be loaded.',
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="digitalExperienceMobileSessionsHistogramRetryButton"
              size="xs"
              onClick={onRetry}
            >
              {i18n.translate('xpack.digitalExperience.mobileSessions.chart.retry', {
                defaultMessage: 'Retry',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}

      {!isCollapsed && !hasFailed && (
        <ChartArea
          height={CHART_HEIGHT}
          isLoading={isLoading}
          hasData={hasSessions}
          emptyMessage={i18n.translate('xpack.digitalExperience.mobileSessions.chart.empty', {
            defaultMessage: 'No sessions in this time range',
          })}
        >
          <Chart size={{ height: CHART_HEIGHT }}>
            <Settings
              theme={baseTheme}
              showLegend={false}
              onBrushEnd={onBrushTimeRange(onTimeRangeSelect)}
            />
            <Axis
              id="bottom"
              position={Position.Bottom}
              tickFormat={(timestamp: number) => formatDate(timestamp)}
            />
            <Axis id="left" position={Position.Left} ticks={3} />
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
      )}
    </EuiPanel>
  );
}
