/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  AnnotationDomainType,
  Axis,
  BarSeries,
  Chart,
  LineAnnotation,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  type TooltipProps,
} from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { ANR_RATE_THRESHOLD, MIN_DAY_USERS } from '../../../../../common/mobile/freezes';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { PartialBucketsEndzones } from '../../../../components/partial_buckets_endzones';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../../utils/brush_time_range';
import { getTimeChartXDomain } from '../../../../utils/histogram_interval';
import { ChartPanel } from '../chart_panel';
import { ANR_RATE_DESCRIPTION } from './freeze_rate_labels';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };
const THRESHOLD_ID = 'anrRateThreshold';
const THRESHOLD_DOMAIN = { min: NaN, max: NaN, includeDataFromIds: [THRESHOLD_ID] };

const TITLE = i18n.translate('xpack.digitalExperience.mobile.anrRateChart.title', {
  defaultMessage: 'Daily user-perceived ANR rate',
});

const NOT_ENOUGH_USERS = i18n.translate(
  'xpack.digitalExperience.mobile.anrRateChart.notEnoughUsers',
  {
    defaultMessage: 'No day in the time range and filters has at least {minUsers} Android users.',
    values: { minUsers: MIN_DAY_USERS },
  }
);

const SHORT_RANGE = i18n.translate('xpack.digitalExperience.mobile.anrRateChart.shortRange', {
  defaultMessage:
    'Google Play computes the ANR rate per day. Pick a time range of two days or more to see it day by day; the rate above covers the whole range.',
});

const SERIES_NAME = i18n.translate('xpack.digitalExperience.mobile.anrRateChart.series', {
  defaultMessage: 'Users with a user-perceived ANR',
});

const THRESHOLD_LABEL = i18n.translate('xpack.digitalExperience.mobile.anrRateChart.threshold', {
  defaultMessage: "Google Play's bad behavior threshold",
});

const THRESHOLD_VALUES = [{ dataValue: ANR_RATE_THRESHOLD, details: THRESHOLD_LABEL }];

/** The Android user-perceived ANR rate per day, against Google Play's bad behavior threshold. */
export function AnrRateChart({
  anr: { isDaily, points, histogram },
  onTimeRangeSelect,
}: Pick<MobileFreezeRatesResponse, 'anr'> & { onTimeRangeSelect: TimeRangeSelect }) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, formatPrecisePercent, timeZone } = useFormatters();
  const xDomain = useMemo(
    () => getTimeChartXDomain({ points, histogram, timeZone, hasBars: true }),
    [points, histogram, timeZone]
  );
  const onBrushEnd = useMemo(() => onBrushTimeRange(onTimeRangeSelect), [onTimeRangeSelect]);
  const headerFormatter = useCallback<NonNullable<TooltipProps['headerFormatter']>>(
    ({ value }) => formatDate(value),
    [formatDate]
  );
  const thresholdStyle = useMemo(
    () => ({ line: { stroke: euiTheme.colors.danger, strokeWidth: 1, dash: [4, 4] } }),
    [euiTheme.colors.danger]
  );
  const thresholdMarker = useMemo(
    () => <span>{formatPrecisePercent(ANR_RATE_THRESHOLD)}</span>,
    [formatPrecisePercent]
  );

  return (
    <ChartPanel
      data-test-subj="digitalExperienceMobileAnrRateChart"
      title={TITLE}
      tooltip={ANR_RATE_DESCRIPTION}
      hasData={isDaily && points.length > 0}
      emptyMessage={isDaily ? NOT_ENOUGH_USERS : SHORT_RANGE}
    >
      <Chart size={CHART_SIZE}>
        <Settings
          baseTheme={baseTheme}
          locale={i18n.getLocale()}
          xDomain={xDomain}
          onBrushEnd={onBrushEnd}
        />
        <Tooltip headerFormatter={headerFormatter} />
        <PartialBucketsEndzones xDomain={xDomain} />
        <Axis id="time" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
        <Axis
          id="anrRateAxis"
          position={Position.Left}
          gridLine={GRID_LINE}
          ticks={3}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatPrecisePercent}
          // So the threshold shows even when every day is far below it
          domain={THRESHOLD_DOMAIN}
        />
        <LineAnnotation
          id={THRESHOLD_ID}
          domainType={AnnotationDomainType.YDomain}
          dataValues={THRESHOLD_VALUES}
          style={thresholdStyle}
          marker={thresholdMarker}
          markerPosition={Position.Right}
        />
        <BarSeries
          id="anrRate"
          name={SERIES_NAME}
          color={euiTheme.colors.vis.euiColorVis2}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="timestamp"
          yAccessors={['rate']}
          data={points}
          enableHistogramMode
          timeZone={timeZone}
          tickFormat={formatPrecisePercent}
        />
      </Chart>
    </ChartPanel>
  );
}
