/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  Axis,
  BarSeries,
  Chart,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  type TooltipProps,
} from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { FREEZE_KINDS, type FreezeKind } from '../../../../../common/mobile/fields';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileFreezesResponse } from '../../../../../common/types/mobile';
import { PartialBucketsEndzones } from '../../../../components/partial_buckets_endzones';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../../utils/brush_time_range';
import { getTimeChartXDomain } from '../../../../utils/histogram_interval';
import { ChartPanel } from '../chart_panel';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };
const STACK_ACCESSORS = ['timestamp'];

const TITLE = i18n.translate('xpack.digitalExperience.mobile.freezes.title', {
  defaultMessage: 'ANRs and hangs over time',
});

const TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.freezes.tooltip', {
  defaultMessage:
    "Times the app's main thread froze, per time bucket. An ANR (Application Not Responding) is reported by EDOT Android when the main thread doesn't respond within the system's timeout. A hang is reported by EDOT iOS when the main thread is blocked for longer than the SDK's hang threshold. Freezes are not counted as crashes.",
});

const EMPTY = i18n.translate('xpack.digitalExperience.mobile.freezes.empty', {
  defaultMessage: 'No ANRs or hangs in the time range and filters.',
});

const FREEZE_KIND_LABELS: Readonly<Record<FreezeKind, string>> = {
  anr: i18n.translate('xpack.digitalExperience.mobile.freezes.anr', {
    defaultMessage: 'ANRs (Android)',
  }),
  hang: i18n.translate('xpack.digitalExperience.mobile.freezes.hang', {
    defaultMessage: 'Hangs (iOS)',
  }),
};

/** The freezes per bucket, a stacked bar per kind; a kind without freezes in the range is left out. */
export function FreezesChart({
  points,
  totals,
  histogram,
  onTimeRangeSelect,
}: Pick<MobileFreezesResponse, 'points' | 'totals'> & {
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, formatNumber, timeZone } = useFormatters();
  const kindColors: Readonly<Record<FreezeKind, string>> = {
    anr: euiTheme.colors.vis.euiColorVis2,
    hang: euiTheme.colors.vis.euiColorVis3,
  };
  const kinds = Object.values(FREEZE_KINDS).filter((kind) => totals[kind] > 0);
  const xDomain = useMemo(
    () => getTimeChartXDomain({ points, histogram, timeZone, hasBars: true }),
    [points, histogram, timeZone]
  );
  const onBrushEnd = useMemo(() => onBrushTimeRange(onTimeRangeSelect), [onTimeRangeSelect]);
  const headerFormatter = useCallback<NonNullable<TooltipProps['headerFormatter']>>(
    ({ value }) => formatDate(value),
    [formatDate]
  );

  return (
    <ChartPanel
      data-test-subj="digitalExperienceMobileFreezesChart"
      title={TITLE}
      tooltip={TOOLTIP}
      hasData={kinds.length > 0}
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
        <Tooltip headerFormatter={headerFormatter} />
        <PartialBucketsEndzones xDomain={xDomain} />
        <Axis id="time" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
        <Axis
          id="freezesAxis"
          position={Position.Left}
          gridLine={GRID_LINE}
          ticks={3}
          maximumFractionDigits={0}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatNumber}
        />
        {kinds.map((kind) => (
          <BarSeries
            key={kind}
            id={kind}
            name={FREEZE_KIND_LABELS[kind]}
            color={kindColors[kind]}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="timestamp"
            yAccessors={[kind]}
            stackAccessors={STACK_ACCESSORS}
            data={points}
            enableHistogramMode
            timeZone={timeZone}
          />
        ))}
      </Chart>
    </ChartPanel>
  );
}
