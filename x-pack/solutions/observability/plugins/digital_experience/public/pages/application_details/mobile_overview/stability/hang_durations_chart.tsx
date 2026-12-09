/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Axis, BarSeries, Chart, Position, ScaleType, Settings, Tooltip } from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { HangDurationBin } from '../../../../../common/mobile/freezes';
import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { useFormatters } from '../../../../hooks/use_formatters';
import { formatDurationMs } from '../../../../utils/format_duration';
import { ChartPanel } from '../chart_panel';
import { HANG_DURATIONS_DESCRIPTION } from './freeze_rate_labels';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };

const TITLE = i18n.translate('xpack.digitalExperience.mobile.hangDurations.title', {
  defaultMessage: 'Hang durations',
});

const EMPTY = i18n.translate('xpack.digitalExperience.mobile.hangDurations.empty', {
  defaultMessage: 'No hangs with a duration in the time range and filters.',
});

const SERIES_NAME = i18n.translate('xpack.digitalExperience.mobile.hangDurations.series', {
  defaultMessage: 'Hangs',
});

const BIN_LABELS: Readonly<Record<HangDurationBin, string>> = {
  under_1s: i18n.translate('xpack.digitalExperience.mobile.hangDurations.under1s', {
    defaultMessage: 'Under 1 s',
  }),
  '1s_to_2s': i18n.translate('xpack.digitalExperience.mobile.hangDurations.1sTo2s', {
    defaultMessage: '1 to 2 s',
  }),
  '2s_to_5s': i18n.translate('xpack.digitalExperience.mobile.hangDurations.2sTo5s', {
    defaultMessage: '2 to 5 s',
  }),
  '5s_and_over': i18n.translate('xpack.digitalExperience.mobile.hangDurations.5sAndOver', {
    defaultMessage: '5 s and over',
  }),
};

const thresholdsLabel = (thresholds: readonly number[]): string =>
  i18n.translate('xpack.digitalExperience.mobile.hangDurations.thresholds', {
    defaultMessage:
      'Hang {count, plural, one {threshold} other {thresholds}} reported: {thresholds}.',
    values: { count: thresholds.length, thresholds: thresholds.map(formatDurationMs).join(', ') },
  });

/** How many hangs lasted how long, and the hang thresholds the app reported them with. */
export function HangDurationsChart({
  hangDurations,
  hangThresholds,
}: Pick<MobileFreezeRatesResponse, 'hangDurations' | 'hangThresholds'>) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatNumber } = useFormatters();
  const data = hangDurations.map(({ bin, hangs }) => ({ bin: BIN_LABELS[bin], hangs }));

  return (
    <ChartPanel
      data-test-subj="digitalExperienceMobileHangDurationsChart"
      title={TITLE}
      tooltip={
        hangThresholds.length > 0
          ? `${HANG_DURATIONS_DESCRIPTION} ${thresholdsLabel(hangThresholds)}`
          : HANG_DURATIONS_DESCRIPTION
      }
      hasData={hangDurations.some(({ hangs }) => hangs > 0)}
      emptyMessage={EMPTY}
    >
      <Chart size={CHART_SIZE}>
        <Settings baseTheme={baseTheme} locale={i18n.getLocale()} />
        <Tooltip />
        <Axis id="bin" position={Position.Bottom} style={HIDDEN_AXIS_LINES} />
        <Axis
          id="hangsAxis"
          position={Position.Left}
          gridLine={GRID_LINE}
          ticks={3}
          maximumFractionDigits={0}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatNumber}
        />
        <BarSeries
          id="hangs"
          name={SERIES_NAME}
          color={euiTheme.colors.vis.euiColorVis3}
          xScaleType={ScaleType.Ordinal}
          yScaleType={ScaleType.Linear}
          xAccessor="bin"
          yAccessors={['hangs']}
          data={data}
        />
      </Chart>
    </ChartPanel>
  );
}
