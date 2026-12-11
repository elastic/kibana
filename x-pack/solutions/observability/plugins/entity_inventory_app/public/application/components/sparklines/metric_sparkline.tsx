/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { PartialTheme } from '@elastic/charts';
import {
  Axis,
  LineSeries,
  Chart,
  DomainPaddingUnit,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  TooltipType,
} from '@elastic/charts';
import { EuiIcon, EuiLoadingChart, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { MetricSeriesPoint } from '@kbn/entity-inventory-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';

const sparklineChartTheme: PartialTheme = {
  chartMargins: { left: 0, right: 0, top: 0, bottom: 0 },
  chartPaddings: { left: 0, right: 0, top: 0, bottom: 0 },
  background: { color: 'transparent' },
};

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
  const { euiTheme } = useEuiTheme();
  const baseTheme = charts.theme.useChartsBaseTheme();
  const sparklineOverrides = charts.theme.useSparklineOverrides();
  const points = useMemo(() => series?.map(({ x, y }) => ({ x: Date.parse(x), y })), [series]);

  // The chart fills the width of its cell item, so it scales with the column instead of sitting at a fixed width.
  const chartSize = { width: '100%', height: euiTheme.size.l };

  if (points && points.length > 0) {
    return (
      <Chart size={chartSize}>
        <Tooltip type={TooltipType.None} />
        <Settings
          theme={[sparklineOverrides, sparklineChartTheme]}
          baseTheme={baseTheme}
          showLegend={false}
          locale={i18n.getLocale()}
        />
        <Axis
          id="metricSparklineY"
          position={Position.Left}
          hide
          gridLine={{ visible: false }}
          domain={{
            min: NaN,
            max: NaN,
            fit: true,
            padding: 0.1,
            paddingUnit: DomainPaddingUnit.DomainRatio,
          }}
        />

        <LineSeries
          id="metricSparkline"
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          data={points}
          color={euiTheme.colors.primary}
        />
      </Chart>
    );
  }

  return (
    <div
      css={css({
        ...chartSize,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      })}
    >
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
