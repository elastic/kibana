/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import { Chart, Heatmap, ScaleType, Settings, Tooltip, TooltipStickTo } from '@elastic/charts';
import type {
  BrushEndListener,
  CustomTooltip,
  ElementClickListener,
  ElementOverListener,
  PartialTheme,
} from '@elastic/charts';
import { EuiPanel } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { DurationStats, LatencyMapUnit } from '../types';
import { LATENCY_MAP_ROWS, rowToDuration } from '../query/duration_rows';
import type { LatencyGrid } from '../query/parse';
import type { TimeGrid } from '../query/time_grid';
import { getYAxisLabels } from '../chart/axis_labels';
import { brushToRange, rangeToHighlight } from '../chart/brush';
import { buildColorBands, buildHeatmapData } from '../chart/encoding';
import type { Cell as GridPosition, CellRange } from '../geometry/cell_range';
import { LAYOUT } from '../geometry/layout';
import { formatColumnTime } from '../geometry/ticks';
import { calibratePlot } from '../geometry/plot_calibration';
import type { ChartCell } from '../geometry/plot_calibration';
import type { PlotArea } from '../geometry/map_geometry';
import type { LatencyMapColors } from '../hooks/use_latency_map_colors';
import { CellDetails } from './cell_details';
import { getInteractionHint } from './unit_text';

/** Room, in pixels, a label of the duration axis needs, to leave blanks between them. */
const Y_LABEL_PX = 18;

export interface LatencyHeatmapProps {
  grid: LatencyGrid;
  timeGrid: TimeGrid;
  stats: DurationStats;
  unit: LatencyMapUnit;
  sampled: boolean;
  /** A click on a cell does something, so the tooltip may say so. */
  canClick: boolean;
  timeZone?: string;
  colors: LatencyMapColors;
  /** The cells of the failed spans alone. */
  failedOnly: boolean;
  /** Height of the chart, in pixels; it takes the width of its container. */
  height: number;
  /** Room kept right of the plot, in pixels: the band labels draw there, over the overlay. */
  rightMargin?: number;
  /** The cells to draw as selected: the selection, the region being moved, the keyboard's. */
  highlight?: CellRange;
  /** What a screen reader hears of the chart. */
  summary: string;
  /** A region was drawn: the chart's own brush, snapped to whole cells. No brush when absent. */
  onBrush?: (range: CellRange) => void;
  onCellClick: (cell: GridPosition) => void;
  /** Where the chart put its cells, whenever it tells us of one. */
  onPlot: (plot: PlotArea) => void;
  /** The cell under the pointer, and undefined when it leaves. */
  onCellHover: (cell?: GridPosition) => void;
}

/** What the chart's events tell of a heatmap cell: where it is on the plot and in the grid. */
const toChartCell = (cell: ChartCell & { datum: ChartDatum }, timeGrid: TimeGrid) =>
  calibratePlot(cell, Math.round((Number(cell.datum.x) - timeGrid.fromMs) / timeGrid.binMs));

/** The cell of a chart event: the chart's own datum, which holds where the cell is and not our counts. */
interface ChartDatum {
  x: number | string;
  y: number | string;
}

const isChartCell = (cell: unknown): cell is ChartCell & { datum: ChartDatum } =>
  typeof (cell as ChartCell | undefined)?.yIndex === 'number' &&
  Boolean((cell as { datum?: unknown } | undefined)?.datum);

const isCell = (element: unknown): element is [ChartCell & { datum: ChartDatum }] =>
  Array.isArray(element) && isChartCell(element[0]);

/**
 * The map as an `@elastic/charts` heatmap: time on X as a raster time scale, the duration rows
 * as categories. One colour scale carries opacity and hue together, see `encodeCell`. The brush,
 * the tooltip and the highlight of the selection are the chart's own.
 *
 * Memoized: the chart re-dispatches its specs on every render, so renders of the host that
 * change nothing of the chart (a hover, a gesture) must not reach it.
 */
export const LatencyHeatmap = React.memo(function LatencyHeatmap({
  grid,
  timeGrid,
  stats,
  unit,
  sampled,
  canClick,
  timeZone,
  colors,
  failedOnly,
  height,
  rightMargin = 0,
  highlight,
  summary,
  onBrush,
  onCellClick,
  onPlot,
  onCellHover,
}: LatencyHeatmapProps) {
  const baseTheme = useElasticChartsTheme();
  const canDrag = Boolean(onBrush);

  const data = useMemo(
    () => buildHeatmapData(grid, timeGrid, failedOnly),
    [grid, timeGrid, failedOnly]
  );
  const bands = useMemo(() => buildColorBands(colors.bandColor), [colors]);

  const rowHeight = Math.max(1, (height - LAYOUT.plotInset.vertical) / LATENCY_MAP_ROWS);
  const yLabels = useMemo(
    () => getYAxisLabels(stats, Math.max(1, Math.ceil(Y_LABEL_PX / rowHeight))),
    [stats, rowHeight]
  );
  const theme = useMemo<PartialTheme>(
    () => ({
      // So that the plot starts where `GRID_ORIGIN` says, whatever the base theme is.
      chartMargins: { top: LAYOUT.plotTopMargin, right: rightMargin, bottom: 0, left: 0 },
      chartPaddings: { top: 0, right: 0, bottom: 0, left: 0 },
      // The panel of the host shows through.
      background: { color: 'transparent' },
      heatmap: {
        // The grid line is the gap between cells, left transparent so that the panel shows through.
        grid: { stroke: { width: LAYOUT.cellGap, color: 'transparent' } },
        cell: {
          maxWidth: 'fill',
          maxHeight: 'fill',
          label: { visible: false },
          border: { strokeWidth: 0 },
        },
        xAxisLabel: { visible: true, fontSize: 10 },
        yAxisLabel: { visible: true, fontSize: 10, width: LAYOUT.yAxisLabelWidth },
        // The region is tinted and outlined; the rest of the map is veiled by the overlay, as the
        // chart's own mask does not leave the selection out of it.
        brushMask: { visible: false },
        brushArea: {
          visible: true,
          fill: colors.selectionFill,
          stroke: colors.selectionStroke,
          strokeWidth: 2,
        },
        // The chart's grips inside the box (two bars next to its walls) read as a text selection
        // while brushing; the handles of the committed selection are our own.
        brushTool: { visible: false },
      },
    }),
    [colors, rightMargin]
  );

  // The chart gives its tooltip its own cell, with the time and row; the counts are ours.
  const dataByCell = useMemo(
    () => new Map(data.map((datum) => [`${datum.x}:${datum.y}`, datum])),
    [data]
  );
  const customTooltip = useMemo<CustomTooltip>(
    () =>
      function LatencyTooltip({ values }) {
        const cell = values[values.length - 1]?.datum as ChartDatum | undefined;
        const datum = cell && dataByCell.get(`${Number(cell.x)}:${Number(cell.y)}`);
        if (!datum || datum.spans <= 0) return null;
        return (
          <EuiPanel paddingSize="s" hasShadow>
            <CellDetails
              // The first and last column can be clipped by the range: their cells start and
              // end there, not on the raster edges beyond it.
              fromMs={Math.max(datum.x, timeGrid.startMs)}
              toMs={Math.min(datum.x + timeGrid.binMs, timeGrid.endMs)}
              minDuration={rowToDuration(datum.y, stats)}
              maxDuration={rowToDuration(datum.y + 1, stats)}
              spans={datum.spans}
              failed={datum.failed}
              failedOnly={failedOnly}
              unit={unit}
              sampled={sampled}
              hint={getInteractionHint(unit, { canDrag, canClick })}
              timeZone={timeZone}
            />
          </EuiPanel>
        );
      },
    [dataByCell, timeGrid, stats, unit, sampled, failedOnly, canDrag, canClick, timeZone]
  );

  const handleBrush: BrushEndListener = (event) => {
    if (!('cells' in event)) return;
    const [cell] = event.cells;
    if (isChartCell(cell)) onPlot(toChartCell(cell, timeGrid));
    const range = brushToRange(event.x, event.y, timeGrid, LATENCY_MAP_ROWS);
    if (range) onBrush?.(range);
  };

  const toPosition = (cell: { datum: ChartDatum }) => ({
    xi: Math.round((Number(cell.datum.x) - timeGrid.fromMs) / timeGrid.binMs),
    yi: Number(cell.datum.y),
  });

  // The chart tells of a cell as the pointer enters it. The first one is all it takes to know
  // where the plot is, for the handles of the selection.
  const handleOver: ElementOverListener = (elements) => {
    const [element] = elements;
    if (!isCell(element)) return;
    onPlot(toChartCell(element[0], timeGrid));
    const { datum } = element[0];
    const spans = dataByCell.get(`${Number(datum.x)}:${Number(datum.y)}`)?.spans ?? 0;
    onCellHover(spans > 0 ? toPosition(element[0]) : undefined);
  };

  const handleClick: ElementClickListener = (elements) => {
    const [element] = elements;
    if (!isCell(element)) return;
    onPlot(toChartCell(element[0], timeGrid));
    onCellClick(toPosition(element[0]));
  };

  return (
    <div data-test-subj="traceLatencyMapChart">
      <Chart size={{ width: '100%', height }}>
        <Settings
          baseTheme={baseTheme}
          theme={theme}
          showLegend={false}
          ariaLabel={summary}
          onBrushEnd={canDrag ? handleBrush : undefined}
          onElementOver={handleOver}
          onElementOut={() => onCellHover(undefined)}
          onElementClick={handleClick}
        />
        {/* Below the cell it is about, not over it: the overlay outlines that cell. */}
        <Tooltip
          customTooltip={customTooltip}
          stickTo={TooltipStickTo.Bottom}
          placement="bottom"
          fallbackPlacements={['top', 'right', 'left']}
          offset={6}
        />
        <Heatmap
          id="traceLatencyMap"
          name={
            unit === 'traces'
              ? i18n.translate('traceLatencyMap.chart.tracesName', { defaultMessage: 'Traces' })
              : i18n.translate('traceLatencyMap.chart.spansName', { defaultMessage: 'Spans' })
          }
          data={data}
          xAccessor="x"
          yAccessor="y"
          valueAccessor="value"
          valueFormatter={(value) => `${value}`}
          colorScale={{ type: 'bands', bands }}
          xScale={{
            type: ScaleType.Time,
            interval: { type: 'fixed', unit: 'ms', value: timeGrid.binMs },
          }}
          xSortPredicate="numAsc"
          ySortPredicate="numDesc"
          // In UTC the chart's raster lands exactly on the grid's epoch-aligned columns
          // (any real zone would shift it by the UTC offset); the labels and the tooltip
          // format times in the user's zone themselves.
          timeZone="UTC"
          xAxisLabelFormatter={(value) =>
            formatColumnTime(
              Number(value),
              timeGrid.binMs,
              timeGrid.endMs - timeGrid.fromMs,
              timeZone
            )
          }
          yAxisLabelFormatter={(value) => yLabels.get(Number(value)) ?? ''}
          highlightedData={highlight ? rangeToHighlight(highlight, timeGrid) : undefined}
        />
      </Chart>
    </div>
  );
});
