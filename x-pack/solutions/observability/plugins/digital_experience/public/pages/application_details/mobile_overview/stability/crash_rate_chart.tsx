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
} from '@elastic/charts';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileCrashRatePoint } from '../../../../../common/types/mobile';
import { PartialBucketsEndzones } from '../../../../components/partial_buckets_endzones';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../../utils/brush_time_range';
import { getTimeChartXDomain } from '../../../../utils/histogram_interval';
import { getZoomedRateDomain } from '../../../../utils/zoomed_rate_domain';
import { ChartPanel } from '../chart_panel';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };
const CRASH_RATE_ACCESSORS = ['crashRate'];

const TITLE = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateTitle', {
  defaultMessage: 'Crash rate over time',
});

const SERIES_NAME = i18n.translate(
  'xpack.digitalExperience.mobile.stability.crashRateSeriesLabel',
  {
    defaultMessage: 'Crash rate',
  }
);

const TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateTooltip', {
  defaultMessage:
    'Share of distinct sessions (session.id) with a crash reported by EDOT Android or EDOT iOS in each time bucket. ANRs, hangs and handled exceptions are not counted as crashes.',
});

const EMPTY = i18n.translate('xpack.digitalExperience.mobile.stability.crashRateEmptyDescription', {
  defaultMessage: 'No sessions in the selected time range and filters.',
});

const crashedSessionsLabel = (
  crashedSessions: number,
  sessions: number,
  formatNumber: (value: number) => string
): string =>
  i18n.translate('xpack.digitalExperience.mobile.stability.crashedSessionsDetail', {
    defaultMessage:
      '{crashed} of {total} {sessions, plural, one {session} other {sessions}} crashed',
    values: {
      crashed: formatNumber(crashedSessions),
      total: formatNumber(sessions),
      sessions,
    },
  });

/** The application's session crash rate over time, on a zoomed two-decimal percent axis. */
export function CrashRateChart({
  points,
  histogram,
  onTimeRangeSelect,
}: {
  points: MobileCrashRatePoint[];
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, formatNumber, formatPrecisePercent, timeZone } = useFormatters();
  const xDomain = useMemo(
    () => getTimeChartXDomain({ points, histogram, timeZone, hasBars: false }),
    [points, histogram, timeZone]
  );
  const yDomain = useMemo(
    () =>
      getZoomedRateDomain(
        points.flatMap(({ crashRate }) => (crashRate === null ? [] : [crashRate]))
      ),
    [points]
  );
  const onBrushEnd = useMemo(() => onBrushTimeRange(onTimeRangeSelect), [onTimeRangeSelect]);
  const headerFormatter = useCallback<NonNullable<TooltipProps['headerFormatter']>>(
    ({ value }) => formatDate(value),
    [formatDate]
  );
  const TooltipFooter = useCallback<
    Exclude<NonNullable<TooltipProps<MobileCrashRatePoint>['footer']>, string>
  >(
    ({ items: [item] }) =>
      item?.datum && item.datum.sessions > 0 ? (
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="digitalExperienceMobileCrashRateSessions"
        >
          {crashedSessionsLabel(item.datum.crashedSessions, item.datum.sessions, formatNumber)}
        </EuiText>
      ) : null,
    [formatNumber]
  );

  return (
    <ChartPanel
      data-test-subj="digitalExperienceMobileCrashRateChart"
      title={TITLE}
      tooltip={TOOLTIP}
      hasData={points.some(({ crashRate }) => crashRate !== null)}
      emptyMessage={EMPTY}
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
        <Tooltip<MobileCrashRatePoint> headerFormatter={headerFormatter} footer={TooltipFooter} />
        <PartialBucketsEndzones xDomain={xDomain} />
        <Axis id="time" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
        <Axis
          id="crashRateAxis"
          position={Position.Left}
          domain={yDomain}
          gridLine={GRID_LINE}
          ticks={3}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatPrecisePercent}
        />
        <LineSeries
          id="crashRate"
          name={SERIES_NAME}
          color={euiTheme.colors.vis.euiColorVis0}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="timestamp"
          yAccessors={CRASH_RATE_ACCESSORS}
          data={points}
          curve={CurveType.CURVE_MONOTONE_X}
          timeZone={timeZone}
        />
      </Chart>
    </ChartPanel>
  );
}
