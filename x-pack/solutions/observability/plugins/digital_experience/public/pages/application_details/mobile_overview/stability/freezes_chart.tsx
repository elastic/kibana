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
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { FreezeKind } from '../../../../../common/mobile/fields';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileFreezesResponse } from '../../../../../common/types/mobile';
import { OpenInDiscoverButton } from '../../../../components/open_in_discover_button';
import { PartialBucketsEndzones } from '../../../../components/partial_buckets_endzones';
import { MOBILE_APPLICATION_EBT_ELEMENTS } from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { onBrushTimeRange } from '../../../../utils/brush_time_range';
import { getTimeChartXDomain } from '../../../../utils/histogram_interval';
import { ChartPanel } from '../chart_panel';

const CHART_SIZE = { height: '100%' };
const GRID_LINE = { visible: true };
const HIDDEN_AXIS_LINES = { tickLine: { visible: false }, axisLine: { visible: false } };
const Y_ACCESSORS: Readonly<Record<FreezeKind, [FreezeKind]>> = { anr: ['anr'], hang: ['hang'] };

const CHART_TITLES: Readonly<Record<FreezeKind, string>> = {
  anr: i18n.translate('xpack.digitalExperience.mobile.freezes.anrChart', {
    defaultMessage: 'ANRs over time',
  }),
  hang: i18n.translate('xpack.digitalExperience.mobile.freezes.hangChart', {
    defaultMessage: 'Hangs over time',
  }),
};

const CHART_TOOLTIPS: Readonly<Record<FreezeKind, string>> = {
  anr: i18n.translate('xpack.digitalExperience.mobile.freezes.anrTooltip', {
    defaultMessage:
      "Times the app's main thread froze, per time bucket, as EDOT Android reports them: an ANR (Application Not Responding) is a main thread that doesn't respond within the system's timeout. ANRs are not counted as crashes.",
  }),
  hang: i18n.translate('xpack.digitalExperience.mobile.freezes.hangTooltip', {
    defaultMessage:
      "Times the app's main thread froze, per time bucket, as EDOT iOS reports them: a hang is a main thread blocked for longer than the SDK's hang threshold. Hangs are not counted as crashes.",
  }),
};

const CHART_EMPTY_MESSAGES: Readonly<Record<FreezeKind, string>> = {
  anr: i18n.translate('xpack.digitalExperience.mobile.freezes.noAnrs', {
    defaultMessage: 'No ANRs in the time range and filters.',
  }),
  hang: i18n.translate('xpack.digitalExperience.mobile.freezes.noHangs', {
    defaultMessage: 'No hangs in the time range and filters.',
  }),
};

const SERIES_NAMES: Readonly<Record<FreezeKind, string>> = {
  anr: i18n.translate('xpack.digitalExperience.mobile.freezes.anr', {
    defaultMessage: 'ANRs (Android)',
  }),
  hang: i18n.translate('xpack.digitalExperience.mobile.freezes.hang', {
    defaultMessage: 'Hangs (iOS)',
  }),
};

/** The freezes of the kind in the range, e.g. "898 ANRs"; `formatted` is `count` as displayed. */
const totalLabel = (kind: FreezeKind, count: number, formatted: string): string =>
  kind === 'anr'
    ? i18n.translate('xpack.digitalExperience.mobile.freezes.anrTotal', {
        defaultMessage: '{count, plural, one {{formatted} ANR} other {{formatted} ANRs}}',
        values: { count, formatted },
      })
    : i18n.translate('xpack.digitalExperience.mobile.freezes.hangTotal', {
        defaultMessage: '{count, plural, one {{formatted} hang} other {{formatted} hangs}}',
        values: { count, formatted },
      });

const CHART_TEST_SUBJECTS: Readonly<Record<FreezeKind, string>> = {
  anr: 'digitalExperienceMobileAnrsChart',
  hang: 'digitalExperienceMobileHangsChart',
};

const DISCOVER_TEST_SUBJECTS: Readonly<Record<FreezeKind, string>> = {
  anr: 'digitalExperienceMobileAnrsOpenInDiscover',
  hang: 'digitalExperienceMobileHangsOpenInDiscover',
};

const DISCOVER_EBT_ELEMENTS: Readonly<Record<FreezeKind, string>> = {
  anr: MOBILE_APPLICATION_EBT_ELEMENTS.ANRS_DISCOVER_LINK,
  hang: MOBILE_APPLICATION_EBT_ELEMENTS.HANGS_DISCOVER_LINK,
};

/**
 * The freezes of one kind per bucket, as bars, with their total in the range in the header and a
 * link to them in Discover, left out without access to Discover or without freezes to open.
 */
export function FreezesChart({
  kind,
  points,
  total,
  histogram,
  discoverHref,
  onTimeRangeSelect,
}: Pick<MobileFreezesResponse, 'points'> & {
  kind: FreezeKind;
  total: number;
  histogram: HistogramBuckets;
  discoverHref: string | undefined;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const { formatDate, formatNumber, timeZone } = useFormatters();
  const kindColors: Readonly<Record<FreezeKind, string>> = {
    anr: euiTheme.colors.vis.euiColorVis6,
    hang: euiTheme.colors.vis.euiColorVis8,
  };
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
      data-test-subj={CHART_TEST_SUBJECTS[kind]}
      title={CHART_TITLES[kind]}
      tooltip={CHART_TOOLTIPS[kind]}
      titleAppend={
        total > 0 ? (
          <EuiText size="s" color="subdued" data-test-subj="digitalExperienceMobileFreezesTotal">
            {totalLabel(kind, total, formatNumber(total))}
          </EuiText>
        ) : null
      }
      action={
        discoverHref && total > 0 ? (
          <OpenInDiscoverButton
            href={discoverHref}
            tileLabel={CHART_TITLES[kind]}
            ebtElement={DISCOVER_EBT_ELEMENTS[kind]}
            data-test-subj={DISCOVER_TEST_SUBJECTS[kind]}
          />
        ) : null
      }
      hasData={total > 0}
      emptyMessage={CHART_EMPTY_MESSAGES[kind]}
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
          id={`${kind}Axis`}
          position={Position.Left}
          gridLine={GRID_LINE}
          ticks={3}
          maximumFractionDigits={0}
          style={HIDDEN_AXIS_LINES}
          tickFormat={formatNumber}
        />
        <BarSeries
          id={kind}
          name={SERIES_NAMES[kind]}
          color={kindColors[kind]}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="timestamp"
          yAccessors={Y_ACCESSORS[kind]}
          data={points}
          enableHistogramMode
          timeZone={timeZone}
        />
      </Chart>
    </ChartPanel>
  );
}
