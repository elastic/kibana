/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import type { YDomainRange } from '@elastic/charts';
import { EuiFlexGrid, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  frozenVisitsPercent,
  slowFramesPercent,
  type MobileRenderingBucket,
  type MobileRenderingResponse,
} from '../../../../../common/mobile/views';
import { useFormatters } from '../../../../hooks/use_formatters';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { MobileLineChart } from '../mobile_line_chart';
import { MobileSectionBody } from '../mobile_section';
import type { MobileRenderingState } from './use_mobile_rendering';

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.rendering.loadError', {
  defaultMessage: 'Could not load the rendering quality',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.rendering.loading', {
  defaultMessage: 'Loading the rendering quality',
});

const NO_RENDERING_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.rendering.empty',
  {
    defaultMessage:
      'No screen visits sent frame data in this time range. Android 7 (API 24) and later and iOS 18 and later report the frames of each screen visit.',
  }
);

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
    'Frames that took over 16 ms, out of all the frames of the visits that sent frame data. The first frame of a visit is left out.',
});

/** A bucket's rates and the visits behind them. */
interface RenderingDatum {
  timestamp: number;
  frozenVisitsPercent: number;
  slowFramesPercent: number;
  visits: number;
}

const toDatum = (bucket: MobileRenderingBucket): RenderingDatum => ({
  timestamp: bucket.timestamp,
  frozenVisitsPercent: frozenVisitsPercent(bucket),
  slowFramesPercent: slowFramesPercent(bucket),
  visits: bucket.visits,
});

/** From 0 up to the highest rate with some headroom; 1% when every rate is 0, not a centered line. */
const rateDomain = (rates: number[]): YDomainRange => {
  const max = Math.max(0, ...rates);
  return { min: 0, max: max > 0 ? max * 1.1 : 1 };
};

/** The two rendering charts of the Performance section, over the visits that sent frame data. */
export function RenderingCharts({
  buckets,
  histogram,
}: Pick<MobileRenderingResponse, 'buckets' | 'histogram'>) {
  const { euiTheme } = useEuiTheme();
  const { setTimeRange } = useTimeRange();
  const { formatNumber } = useFormatters();
  const data = useMemo(() => buckets.map(toDatum), [buckets]);
  const frozenDomain = useMemo(() => rateDomain(data.map((datum) => datum.frozenVisitsPercent)), [data]);
  const slowDomain = useMemo(() => rateDomain(data.map((datum) => datum.slowFramesPercent)), [data]);
  const formatPercent = useCallback(
    (value: number) => `${formatNumber(Math.round(value * 10) / 10)}%`,
    [formatNumber]
  );
  const tooltipFooter = useCallback(
    ({ visits }: RenderingDatum) =>
      i18n.translate('xpack.digitalExperience.mobile.rendering.visits', {
        defaultMessage: '{visits, plural, one {# screen visit} other {# screen visits}}',
        values: { visits },
      }),
    []
  );

  return (
    <EuiFlexGrid columns={2} gutterSize="m">
      <EuiFlexItem>
        <MobileLineChart
          data-test-subj="digitalExperienceMobileFrozenVisitsChart"
          title={FROZEN_TITLE}
          tooltip={FROZEN_TOOLTIP}
          hasData
          emptyMessage={NO_RENDERING_DESCRIPTION}
          data={data}
          histogram={histogram}
          onTimeRangeSelect={setTimeRange}
          seriesId="frozenVisits"
          seriesName={FROZEN_TITLE}
          yAccessor="frozenVisitsPercent"
          color={euiTheme.colors.vis.euiColorVis2}
          yAxisId="frozenVisitsAxis"
          yDomain={frozenDomain}
          formatValue={formatPercent}
          tooltipFooter={tooltipFooter}
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <MobileLineChart
          data-test-subj="digitalExperienceMobileSlowFramesChart"
          title={SLOW_TITLE}
          tooltip={SLOW_TOOLTIP}
          hasData
          emptyMessage={NO_RENDERING_DESCRIPTION}
          data={data}
          histogram={histogram}
          onTimeRangeSelect={setTimeRange}
          seriesId="slowFrames"
          seriesName={SLOW_TITLE}
          yAccessor="slowFramesPercent"
          color={euiTheme.colors.vis.euiColorVis3}
          yAxisId="slowFramesAxis"
          yDomain={slowDomain}
          formatValue={formatPercent}
          tooltipFooter={tooltipFooter}
        />
      </EuiFlexItem>
    </EuiFlexGrid>
  );
}

/** The rendering quality of screen visits over time, in its own states inside the Performance section. */
export function Rendering({
  renderingState: { rendering: response, ...state },
}: {
  renderingState: MobileRenderingState;
}) {
  return (
    <MobileSectionBody
      state={{ response, ...state }}
      isEmpty={({ buckets }) => buckets.length === 0}
      emptyMessage={NO_RENDERING_DESCRIPTION}
      loadErrorTitle={LOAD_ERROR_TITLE}
      loadingLabel={LOADING_LABEL}
      testSubjPrefix="digitalExperienceMobileRendering"
    >
      {({ buckets, histogram }) => <RenderingCharts buckets={buckets} histogram={histogram} />}
    </MobileSectionBody>
  );
}
