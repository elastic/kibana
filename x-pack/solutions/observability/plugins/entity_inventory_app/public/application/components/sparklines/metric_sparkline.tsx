/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { PartialTheme } from '@elastic/charts';
import { Chart, LineSeries, ScaleType, Settings, Tooltip, TooltipType } from '@elastic/charts';
import { EuiIcon, EuiLoadingChart } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { MetricSeriesPoint } from '@kbn/entity-inventory-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';

const CHART_SIZE = { width: 64, height: 24 } as const;

const sparklineChartTheme: PartialTheme = {
  chartMargins: { left: 0, right: 0, top: 0, bottom: 0 },
  chartPaddings: { left: 0, right: 0, top: 0, bottom: 0 },
  background: { color: 'transparent' },
};

const placeholderStyle = css({
  ...CHART_SIZE,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
});

export interface MetricSparklineProps {
  /** The metric's series; `undefined` when none has arrived. */
  series: readonly MetricSeriesPoint[] | undefined;
  /** True while the series is requested. */
  isLoading: boolean;
}

/** A compact line of `series`: a loading chart while loading without a series, otherwise the series or the no-data icon. */
export const MetricSparkline = ({ series, isLoading }: MetricSparklineProps) => {
  const {
    services: { charts },
  } = useKibana();
  const baseTheme = charts.theme.useChartsBaseTheme();
  const sparklineOverrides = charts.theme.useSparklineOverrides();
  const points = useMemo(() => series?.map(({ x, y }) => ({ x: Date.parse(x), y })), [series]);

  if (points && points.length > 0) {
    return (
      <Chart size={CHART_SIZE}>
        <Tooltip type={TooltipType.None} />
        <Settings
          theme={[sparklineOverrides, sparklineChartTheme]}
          baseTheme={baseTheme}
          showLegend={false}
          locale={i18n.getLocale()}
        />
        <LineSeries
          id="metricSparkline"
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          data={points}
          color={baseTheme.colors.defaultVizColor}
        />
      </Chart>
    );
  }

  return (
    <div css={placeholderStyle}>
      {isLoading && !points ? (
        <EuiLoadingChart />
      ) : (
        <EuiIcon
          type="chartLine"
          color="subdued"
          aria-hidden={true}
          data-test-subj="entityInventoryMetricSparklineNoData"
        />
      )}
    </div>
  );
};
