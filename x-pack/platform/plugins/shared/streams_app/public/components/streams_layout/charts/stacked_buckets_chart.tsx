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
  TooltipStickTo,
  niceTimeFormatter,
} from '@elastic/charts';
import type { BrushEndListener, XYBrushEvent } from '@elastic/charts';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../../../hooks/use_kibana';
import { getChartTimeZone } from '../../stream_detail_overview/ingest_rate_chart';

const CHART_HEIGHT = 200;

export interface StackedBucketBar {
  id: string;
  name: string;
  color: string;
}

/**
 * Stacked bars per bucket, one per entry of `bars`, with the height, axes and tooltip of the
 * documents chart.
 */
export function StackedBucketsChart<Bucket extends { x: number }>({
  buckets,
  bars,
  window,
  bucketMs,
  onBrushEnd,
  dataTestSubj,
}: {
  buckets: Bucket[];
  bars: ReadonlyArray<StackedBucketBar>;
  window: { start: string; end: string };
  bucketMs: number;
  onBrushEnd?: (range: { from: string; to: string }) => void;
  dataTestSubj: string;
}) {
  const chartBaseTheme = useElasticChartsTheme();
  const {
    core: { uiSettings },
  } = useKibana();

  const timeZone = useMemo(() => getChartTimeZone(uiSettings), [uiSettings]);

  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  const xFormatter = niceTimeFormatter([start, end]);

  const handleBrushEnd = useCallback<BrushEndListener>(
    (brushEvent) => {
      const { x } = brushEvent as XYBrushEvent;
      if (!x || !onBrushEnd) return;
      const [min, max] = x;
      onBrushEnd({ from: new Date(min).toISOString(), to: new Date(max).toISOString() });
    },
    [onBrushEnd]
  );

  return (
    <div data-test-subj={dataTestSubj}>
      <Chart size={{ width: '100%', height: CHART_HEIGHT }}>
        <Settings
          showLegend
          legendPosition={Position.Right}
          xDomain={{ min: start, max: end, minInterval: bucketMs }}
          locale={i18n.getLocale()}
          baseTheme={chartBaseTheme}
          onBrushEnd={onBrushEnd ? handleBrushEnd : undefined}
          allowBrushingLastHistogramBin
        />
        <Tooltip stickTo={TooltipStickTo.Top} headerFormatter={({ value }) => xFormatter(value)} />
        <Axis
          id="x-axis"
          position={Position.Bottom}
          showOverlappingTicks
          tickFormat={xFormatter}
          gridLine={{ visible: false }}
        />
        <Axis
          id="y-axis"
          ticks={3}
          position={Position.Left}
          tickFormat={(value) => String(value)}
        />
        {bars.map(({ id, name, color }) => (
          <BarSeries
            key={id}
            id={id}
            name={name}
            color={color}
            timeZone={timeZone}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="x"
            yAccessors={[id]}
            stackAccessors={['x']}
            data={buckets}
            enableHistogramMode
          />
        ))}
      </Chart>
    </div>
  );
}
