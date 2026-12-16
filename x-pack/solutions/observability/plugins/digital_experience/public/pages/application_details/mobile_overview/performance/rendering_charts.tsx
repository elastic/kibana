/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiFlexGrid, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HistogramBuckets } from '../../../../../common/types/applications';
import type { MobileRenderingPoint } from '../../../../../common/types/mobile';
import { useFormatters } from '../../../../hooks/use_formatters';
import type { TimeRangeSelect } from '../../../../utils/brush_time_range';
import { crashRateYDomain } from '../crash_rate_domain';
import { MobileLineChart } from '../mobile_line_chart';
import { MobileSectionBody } from '../mobile_section';
import { RawEventsPartialAccessCallout } from '../raw_events_partial_access_callout';
import { RawEventsQueryCallout } from '../raw_events_query_callout';
import type { MobileRenderingState } from './use_mobile_rendering';

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.rendering.loadError', {
  defaultMessage: 'Could not load the rendering quality',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.rendering.loading', {
  defaultMessage: 'Loading the rendering quality',
});

const NO_RENDERING_DESCRIPTION = i18n.translate('xpack.digitalExperience.mobile.rendering.empty', {
  defaultMessage:
    'No screen visits sent frame data in this time range. Android 7 (API 24) and later and iOS 18 and later report the frames of each screen visit.',
});

const FROZEN_TITLE = i18n.translate('xpack.digitalExperience.mobile.rendering.frozenChart', {
  defaultMessage: '% of screen visits with a frozen frame',
});

const FROZEN_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.rendering.frozenTooltip', {
  defaultMessage:
    'Screen visits with at least one frame that took over 700 ms, out of the visits that sent frame data. Visits from devices that send none are left out.',
});

const SLOW_TITLE = i18n.translate('xpack.digitalExperience.mobile.rendering.slowChart', {
  defaultMessage: '% slow frames',
});

const SLOW_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.rendering.slowTooltip', {
  defaultMessage:
    'Frames that took over 16 ms, frozen ones included, out of all the frames of the visits that sent frame data. The first frame of a visit is left out.',
});

const RATE_CHARTS = [
  {
    rate: 'frozenVisitRate',
    title: FROZEN_TITLE,
    tooltip: FROZEN_TOOLTIP,
    testSubj: 'digitalExperienceMobileFrozenVisitsChart',
  },
  {
    rate: 'slowFrameRate',
    title: SLOW_TITLE,
    tooltip: SLOW_TOOLTIP,
    testSubj: 'digitalExperienceMobileSlowFramesChart',
  },
] as const;

/** The two rendering charts of the Performance section, over the visits that sent frame data. */
export function RenderingCharts({
  points,
  histogram,
  onTimeRangeSelect,
}: {
  points: MobileRenderingPoint[];
  histogram: HistogramBuckets;
  onTimeRangeSelect: TimeRangeSelect;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatPrecisePercent } = useFormatters();
  const colors = [euiTheme.colors.vis.euiColorVis2, euiTheme.colors.vis.euiColorVis3];
  const domains = useMemo(
    () => RATE_CHARTS.map(({ rate }) => crashRateYDomain(points.map((point) => point[rate]))),
    [points]
  );
  const tooltipFooter = useCallback(
    ({ visits }: MobileRenderingPoint) =>
      visits > 0
        ? i18n.translate('xpack.digitalExperience.mobile.rendering.visits', {
            defaultMessage: '{visits, plural, one {# screen visit} other {# screen visits}}',
            values: { visits },
          })
        : null,
    []
  );

  return (
    <EuiFlexGrid columns={2} gutterSize="m">
      {RATE_CHARTS.map(({ rate, title, tooltip, testSubj }, index) => (
        <EuiFlexItem key={rate}>
          <MobileLineChart
            data-test-subj={testSubj}
            title={title}
            tooltip={tooltip}
            hasData={points.some((point) => point[rate] !== null)}
            emptyMessage={NO_RENDERING_DESCRIPTION}
            data={points}
            histogram={histogram}
            onTimeRangeSelect={onTimeRangeSelect}
            seriesId={rate}
            seriesName={title}
            yAccessor={rate}
            color={colors[index]}
            yAxisId={`${rate}Axis`}
            yDomain={domains[index]}
            formatValue={formatPrecisePercent}
            tooltipFooter={tooltipFooter}
          />
        </EuiFlexItem>
      ))}
    </EuiFlexGrid>
  );
}

/** The rendering quality of screen visits over time, in its own states inside the Performance section. */
export function Rendering({
  renderingState: { rendering: response, ...state },
  onTimeRangeSelect,
  isQueryIgnored,
}: {
  renderingState: MobileRenderingState;
  onTimeRangeSelect: TimeRangeSelect;
  /** Whether the Overview has a search query, which the charts can't apply to the events. */
  isQueryIgnored: boolean;
}) {
  return (
    <>
      <RawEventsQueryCallout
        isQueryIgnored={isQueryIgnored}
        data-test-subj="digitalExperienceMobileRenderingQueryIgnored"
      />
      {/* Above the empty state too, which may only mean the user can't read the frame data. */}
      <RawEventsPartialAccessCallout
        isPartial={!state.error && Boolean(response?.isPartial)}
        data-test-subj="digitalExperienceMobileRenderingPartialAccess"
      />
      <MobileSectionBody
        state={{ response, ...state }}
        isEmpty={({ points }) => points.length === 0}
        emptyMessage={NO_RENDERING_DESCRIPTION}
        loadErrorTitle={LOAD_ERROR_TITLE}
        loadingLabel={LOADING_LABEL}
        testSubjPrefix="digitalExperienceMobileRendering"
      >
        {({ points, histogram }) => (
          <RenderingCharts
            points={points}
            histogram={histogram}
            onTimeRangeSelect={onTimeRangeSelect}
          />
        )}
      </MobileSectionBody>
    </>
  );
}
