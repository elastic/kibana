/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import {
  EuiDelayRender,
  EuiFlexGroup,
  EuiLoadingChart,
  EuiProgress,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiText,
  useEuiTheme,
  useResizeObserver,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type {
  DurationStats,
  LatencyMapCell,
  LatencyMapLoader,
  LatencyMapSelection,
  LatencyMapUnit,
  RunEsql,
  TraceSource,
} from '../types';
import { LATENCY_MAP_INNER_ROWS, rowToDuration } from '../query/duration_rows';
import { getMapSource } from '../query/latency_map_query';
import { getCellKey } from '../query/parse';
import type { LatencyGrid } from '../query/parse';
import { getTimeGridKey } from '../query/time_grid';
import type { TimeGrid } from '../query/time_grid';
import { clampRange, isSameRange } from '../geometry/cell_range';
import type { Cell, CellRange } from '../geometry/cell_range';
import { LAYOUT, getTimeBinsForWidth } from '../geometry/layout';
import { createMapGeometry } from '../geometry/map_geometry';
import type { MapGeometry, PlotArea } from '../geometry/map_geometry';
import { estimatePlot } from '../geometry/plot_calibration';
import { formatDuration, formatTimestamp } from '../geometry/ticks';
import { useLatencyGrid } from '../hooks/use_latency_grid';
import { useLatencyMapColors } from '../hooks/use_latency_map_colors';
import { usePlotCalibration } from '../hooks/use_plot_calibration';
import { useSelectionGestures } from '../hooks/use_selection_gestures';
import { useSettledWidth } from '../hooks/use_settled_width';
import { getMapBands } from '../operations/operation_bands';
import type { LatencyMapOperation } from '../operations/operation_bands';
import { operationToEsqlCondition } from '../operations/to_esql';
import type { DurationBand } from '../operations/detect_bands';
import { getKeyboardRange, reduceKeyboard } from '../selection/keyboard';
import type { KeyboardState } from '../selection/keyboard';
import { getGridTotals, getSelectionCounts, isFailureRegion } from '../selection/counts';
import { findSlowestPercentile, getSlowestRange } from '../selection/slowest';
import type { SlowestPercentile } from '../selection/slowest';
import { selectionToEsqlCondition } from '../selection/to_esql';
import { BandMarkers } from './band_markers';
import { CellDetails } from './cell_details';
import { LatencyHeatmap } from './latency_heatmap';
import { LatencyMapLegend } from './legend';
import { MapHeader } from './map_header';
import { SelectionSummary } from './selection_summary';
import { SelectionOverlay } from './selection_overlay';
import { getCountText, getLayerLabel, getSlowestLabel } from './unit_text';

export interface LatencyMapProps {
  /** The traces to map: index pattern, time range and filters. */
  source: TraceSource;
  /** Runs the map's ES|QL queries. The host decides how, and what a failed query looks like. */
  runEsql: RunEsql;
  /**
   * `traces` shows each trace once, at its root span's time and end-to-end duration, and
   * selects traces. Every span when absent.
   */
  unit?: LatencyMapUnit;
  /**
   * ES|QL conditions over raw fields that only the map applies, such as failed traces only.
   * A selection's condition does not carry them.
   */
  mapFilters?: string[];
  /**
   * The spans the map is about, such as one service's calls, as an ES|QL condition over raw
   * fields. The map shows only them and a selection's condition carries it.
   */
  selectionCondition?: string;
  /** The selection. The map is controlled: pass back what `onSelectionCommit` gives. */
  selection?: LatencyMapSelection;
  /**
   * Whether the host filters the query to failed spans (`FAILED_SPAN_CONDITION`). With
   * `onFailedOnlyChange`, the errors filter is the host's: the filter asks the host to
   * write or remove that filter, a selection's condition never carries the failure clause
   * itself, and this prop is what the filter shows. Without it, the filter is the map's own
   * state and a selection says `failedOnly` on its own.
   */
  failedOnly?: boolean;
  /** The errors filter changed, for hosts that keep the failure filter in their query. */
  onFailedOnlyChange?: (failedOnly: boolean) => void;
  /**
   * Called once a draw, move or resize ends, and when the selection is cleared, with the
   * selection and its ES|QL condition (both undefined on clear). The map never navigates.
   */
  onSelectionCommit: (
    selection: LatencyMapSelection | undefined,
    esqlCondition: string | undefined
  ) => void;
  /** A click on a cell with spans. The selection is left as it is. */
  onCellClick?: (cell: LatencyMapCell) => void;
  /**
   * The interactions the host can act on, by pointer and keyboard. Both on when absent; a click
   * also needs `onCellClick`. With `drag` off nothing selects and `selection` is not shown.
   */
  interactions?: { drag?: boolean; click?: boolean };
  /**
   * The cell whose span the host has open after `onCellClick` (in a flyout, say): outlined,
   * apart from the selection, until the host takes it back.
   */
  activeCell?: LatencyMapSelection;
  /** The duration statistics of the range once known, and whether the map is sampled. */
  onStats?: (stats: DurationStats & { sampled: boolean }) => void;
  /** The map of a source finished loading. */
  onLoad?: (source: TraceSource) => void;
  /** Buttons and links of the host, next to the selection's bounds. */
  renderSelectionActions?: (selection: LatencyMapSelection, esqlCondition: string) => ReactNode;
  /**
   * Narrow the host to one operation, with the operation's ES|QL condition
   * (`operationToEsqlCondition`), ready to put in a query. With this, the map loads the
   * per-operation duration histograms and offers the duration-groups dropdown; a focused
   * map draws the groups as labelled bands right of the plot, where a click selects one.
   */
  onFocusOperation?: (operation: LatencyMapOperation, esqlCondition: string) => void;
  /** The operation the host is narrowed to: shows the badge and reserves the band gutter. */
  focusedOperation?: LatencyMapOperation;
  onClearOperation?: () => void;
  /**
   * The host is refetching what follows the map's query, such as the documents after a
   * committed selection: the loading line runs while it does. The map's own queries show
   * the same line on their own.
   */
  isUpdating?: boolean;
  /** Height of the chart, axes included, in pixels. */
  height?: number;
  /** IANA time zone of the time axis. The browser's when absent. */
  timeZone?: string;
  'data-test-subj'?: string;
}

/**
 * The props of a map whose host loads the data: those of {@link LatencyMapProps} without the
 * runner, without the duration groups and without the ES|QL conditions, which only ES|QL
 * reads. The host applies its own filters in the loader.
 */
export interface HostLoadedLatencyMapProps extends Omit<
  LatencyMapProps,
  | 'runEsql'
  | 'onFocusOperation'
  | 'focusedOperation'
  | 'onClearOperation'
  | 'mapFilters'
  | 'selectionCondition'
> {
  /**
   * Loads the map's data in place of its ES|QL queries, for a host whose data they cannot
   * read, such as pre-aggregated duration histograms. Nothing is sampled. A selection's
   * ES|QL condition is still given, for the host to use or ignore. The loader is not given
   * `unit`, which only changes the labels: a host that switches it puts it in `contextKey`.
   */
  loader: LatencyMapLoader;
  /**
   * How finely the data tells time apart, in milliseconds, such as the minute of
   * pre-aggregated metrics: columns are a whole number of it wide. One millisecond when absent.
   */
  timeResolutionMs?: number;
}

/** Either map: the one implementation takes its data from a runner or from a loader. */
type LatencyMapViewProps = Omit<LatencyMapProps, 'runEsql'> &
  Partial<Pick<LatencyMapProps, 'runEsql'>> &
  Partial<Pick<HostLoadedLatencyMapProps, 'loader' | 'timeResolutionMs'>>;

const withoutFailedOnly = ({ failedOnly, ...selection }: LatencyMapSelection) => selection;

/** Value equality of selections: the host re-parses the prop from its query every render. */
const isSameSelection = (a?: LatencyMapSelection, b?: LatencyMapSelection) =>
  a === b ||
  Boolean(
    a &&
    b &&
    a.from === b.from &&
    a.to === b.to &&
    a.minDuration === b.minDuration &&
    a.maxDuration === b.maxDuration &&
    Boolean(a.failedOnly) === Boolean(b.failedOnly)
  );

/** Until the chart tells where its cells are, the pixels of the geometry mean nothing. */
const UNCALIBRATED: PlotArea = { left: 0, top: 0, colWidth: 1, rowHeight: 1 };

/**
 * Time on X, duration on a log scale on Y with a reserved row from the p99 up. Opacity is how
 * many spans are in a cell, hue how many of them failed. Draw a region to select spans, then
 * move or resize it with its handles, or select with the keyboard. The chart is `@elastic/charts`.
 */
export function LatencyMap(props: LatencyMapProps) {
  return <LatencyMapView {...props} />;
}

/**
 * The same map over data its host loads, such as pre-aggregated duration histograms that
 * ES|QL cannot bin: a `loader` in place of `runEsql`.
 */
export function HostLoadedLatencyMap(props: HostLoadedLatencyMapProps) {
  return <LatencyMapView {...props} />;
}

function LatencyMapView({
  source,
  runEsql,
  loader,
  timeResolutionMs,
  unit = 'spans',
  mapFilters,
  selectionCondition,
  selection,
  failedOnly: hostFailedOnly,
  onFailedOnlyChange,
  onSelectionCommit,
  onCellClick: onHostCellClick,
  interactions,
  activeCell,
  onStats,
  onLoad,
  renderSelectionActions,
  onFocusOperation,
  focusedOperation,
  onClearOperation,
  isUpdating,
  height = LAYOUT.defaultHeight,
  timeZone,
  'data-test-subj': dataTestSubj = 'traceLatencyMap',
}: LatencyMapViewProps) {
  const canDrag = interactions?.drag ?? true;
  const clickOff = interactions?.click === false;
  const onCellClick = clickOff ? undefined : onHostCellClick;
  const isInteractive = canDrag || Boolean(onCellClick);
  const colors = useLatencyMapColors();
  const { euiTheme } = useEuiTheme();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { width: measuredWidth } = useResizeObserver(container);
  const width = Math.max(measuredWidth, LAYOUT.minWidth);
  // Nothing is loaded before the map is measured, and a resize is followed once it stops, into
  // the time columns of its tier: dragging a window edge does not load the data again.
  const settledWidth = useSettledWidth(measuredWidth);
  // With the operations feature, the band gutter always counts against the bin tier, so
  // bands appearing after the grid change the margin but never the tier - nothing reloads.
  const operationsEnabled = Boolean(onFocusOperation || focusedOperation);
  const targetBins = getTimeBinsForWidth(
    settledWidth,
    operationsEnabled ? LAYOUT.bandLabelsWidth : 0
  );
  // A host loader reads the time range and `contextKey` of the source as given: the ES|QL
  // clauses of the unit, selection and map filters mean nothing to it, so they stay out.
  const mapSource = loader
    ? source
    : getMapSource(source, { unit, selectionCondition, mapFilters });
  const { grid, stats, timeGrid, sampling, operations, isLoading, isEmpty, error, loadedSource } =
    useLatencyGrid({
      source: mapSource,
      runEsql,
      loader,
      targetBins,
      timeResolutionMs,
      enabled: settledWidth > 0,
      loadOperations: operationsEnabled,
    });
  const sampled = Boolean(sampling);
  const mapBands = useMemo(
    () => (operations && stats ? getMapBands(operations, stats) : undefined),
    [operations, stats]
  );
  // The bands of the one operation the map shows, when its durations fall into groups: an
  // operation with one group has nothing to mark, and gets no gutter.
  const focusedBands =
    mapBands?.focused && mapBands.focused.bands.length > 0 ? mapBands.focused : undefined;
  // Room for the band labels only while bands are drawn. A host focused on one operation
  // likely has bands to show, so the room is there from the start and the map does not shift
  // later; once its histogram says otherwise, the room goes.
  const showBands = mapBands ? Boolean(focusedBands) : Boolean(focusedOperation);
  const rightMargin = operationsEnabled && showBands ? LAYOUT.bandLabelsWidth : 0;

  const callbacks = useRef({ onStats, onLoad });
  callbacks.current = { onStats, onLoad };
  useEffect(() => {
    if (stats) callbacks.current.onStats?.({ ...stats, sampled });
  }, [stats, sampled]);
  useEffect(() => {
    if (loadedSource) callbacks.current.onLoad?.(loadedSource);
  }, [loadedSource]);

  // A new grid (the map resized into another tier, or its range changed) puts cells elsewhere.
  const gridKey = getTimeGridKey(timeGrid);
  // Where the chart put its cells, for as long as it keeps its height and its columns.
  const { plot, handlePlot } = usePlotCalibration({
    plotKey: `${height}:${gridKey}`,
    width,
    rightMargin,
    timeGrid,
  });

  const geometry = useMemo(
    () =>
      stats && timeGrid
        ? createMapGeometry({ plot: plot ?? UNCALIBRATED, timeGrid, stats })
        : undefined,
    [stats, timeGrid, plot]
  );
  // The bands are read with the map, not found under the pointer: until the chart has told
  // where its cells are, they go by where its layout puts the plot.
  const bandGeometry = useMemo(
    () =>
      plot || !focusedBands || !stats || !timeGrid
        ? geometry
        : createMapGeometry({
            plot: estimatePlot({
              // The chart is as wide as the map is measured, below the map's least width too.
              width: measuredWidth || width,
              height,
              rightMargin,
              bins: timeGrid.bins,
            }),
            timeGrid,
            stats,
          }),
    [plot, focusedBands, stats, timeGrid, geometry, measuredWidth, width, height, rightMargin]
  );

  // With `onFailedOnlyChange` the host's query filter owns the outcome and the prop is the
  // filter; a selection whose condition still carries the failure clause (a shared URL from
  // before the host filter) shows as failed too. Without it, the map keeps its own state.
  const controlled = onFailedOnlyChange !== undefined;

  // A commit shows at once: the committed selection (or clear) stays rendered while the host
  // round-trips it through its query, so the box never snaps back to its old place. The prop
  // takes over as soon as it moves - to the committed value, or wherever else the host went.
  const [pendingCommit, setPendingCommit] = useState<{
    selection: LatencyMapSelection | undefined;
    propAtCommit: LatencyMapSelection | undefined;
  }>();
  const selectionProp = useRef(selection);
  selectionProp.current = selection;
  useEffect(() => {
    setPendingCommit((pending) => {
      if (!pending) return pending;
      // The prop moved since the commit: whatever it says now wins, pending or not.
      if (!isSameSelection(selection, pending.propAtCommit)) return undefined;
      // The prop already says what was committed: nothing left to wait for.
      if (isSameSelection(selection, pending.selection)) return undefined;
      return pending;
    });
  }, [selection]);
  const currentSelection = pendingCommit ? pendingCommit.selection : selection;
  const displaySelection = canDrag ? currentSelection : undefined;

  const [localFailedOnly, setLocalFailedOnly] = useState(Boolean(displaySelection?.failedOnly));
  const selectionFailedOnly = displaySelection ? Boolean(displaySelection.failedOnly) : undefined;
  useEffect(() => {
    if (selectionFailedOnly !== undefined) setLocalFailedOnly(selectionFailedOnly);
  }, [selectionFailedOnly]);
  const failedOnly = controlled
    ? Boolean(hostFailedOnly || displaySelection?.failedOnly)
    : localFailedOnly;
  // Once the user chooses an outcome with the errors filter, a drawn region keeps it: the failure
  // inference below only speaks while the user has not.
  const outcomeChosen = useRef(false);

  const commit = useCallback(
    (next: LatencyMapSelection | undefined) => {
      if (!next) outcomeChosen.current = false;
      setPendingCommit({ selection: next, propAtCommit: selectionProp.current });
      onSelectionCommit(
        next,
        next && selectionToEsqlCondition(next, { unit, scope: selectionCondition })
      );
    },
    [onSelectionCommit, unit, selectionCondition]
  );

  // The percentile the user picked on the menu: when several percentiles coincide on the same
  // rows (a spike holding most spans), the committed range alone cannot tell them apart.
  const [chosenSlowest, setChosenSlowest] = useState<SlowestPercentile>();
  const [keyboard, setKeyboard] = useState<KeyboardState>();
  const [hoverCell, setHoverCell] = useState<Cell>();

  // The same object for as long as it covers the same cells: a host handing the selection in
  // a new object each render (parsed from its query, say) must not redraw the chart.
  const committedRangeRef = useRef<CellRange>();
  const committedRange = useMemo(() => {
    const next =
      geometry && displaySelection ? geometry.selectionToRange(displaySelection) : undefined;
    const previous = committedRangeRef.current;
    if (next && previous && isSameRange(next, previous)) return previous;
    committedRangeRef.current = next;
    return next;
  }, [geometry, displaySelection]);
  // The cell whose span the host has open, outlined until the host takes it back.
  const activeRect = useMemo(
    () =>
      geometry && plot && activeCell
        ? geometry.rangeToRect(geometry.selectionToRange(activeCell))
        : undefined,
    [geometry, plot, activeCell]
  );
  // Every span of the map, failed and not: the errors switch needs to know whether there are
  // any, and a drawn region is read against them.
  const gridTotals = useMemo(() => (grid ? getGridTotals(grid) : undefined), [grid]);
  const describeCell = useCallback(
    (cell: Cell) => {
      const counts = grid?.cells.get(getCellKey(cell.xi, cell.yi, grid.bins));
      const cellStartMs = timeGrid!.fromMs + cell.xi * timeGrid!.binMs;
      const failed = counts?.failed ?? 0;
      return {
        // The first and last column can be clipped by the range: their cells start and end
        // there, not on the raster edges beyond it.
        fromMs: Math.max(cellStartMs, timeGrid!.startMs),
        toMs: Math.min(cellStartMs + timeGrid!.binMs, timeGrid!.endMs),
        minDuration: rowToDuration(cell.yi, stats!),
        maxDuration: rowToDuration(cell.yi + 1, stats!),
        // With "failed only" the map shows the failed spans alone, and so does the cell.
        spans: failedOnly ? failed : (counts?.spans ?? 0),
        failed,
        failedOnly,
      };
    },
    [grid, timeGrid, stats, failedOnly]
  );

  // The outcome a region is about, as a commit resolves it. With a host filter the failure
  // clause is the host's, never the selection's - unless the selection carries its own
  // (inferred, or from a shared URL) while the host filter is off: moving or resizing that
  // region keeps it about failures. A new region (drawn, from the keyboard, a shortcut)
  // starts afresh: where failures concentrate it is about them, as long as the user has not
  // chosen an outcome with the errors filter - on its own under a host filter too, so that
  // clearing the region takes the inference away with it.
  const resolveRegion = useCallback(
    (
      range: CellRange,
      mapGeometry: MapGeometry,
      { ofSelection = false } = {}
    ): LatencyMapSelection => {
      const ownFailedOnly = ofSelection ? displaySelection?.failedOnly : undefined;
      const next = mapGeometry.rangeToSelection(
        range,
        controlled ? (hostFailedOnly ? undefined : ownFailedOnly) : failedOnly
      );
      const filterOn = controlled ? Boolean(hostFailedOnly) : failedOnly;
      if (filterOn || next.failedOnly || outcomeChosen.current || !grid || !timeGrid || !stats) {
        return next;
      }
      const counts = getSelectionCounts({ grid, timeGrid, stats, selection: next });
      return gridTotals && isFailureRegion(counts, gridTotals)
        ? { ...next, failedOnly: true }
        : next;
    },
    [displaySelection, controlled, hostFailedOnly, failedOnly, grid, timeGrid, stats, gridTotals]
  );

  // What a keyboard region would commit: its bounds, with the counts of the cells it covers,
  // over the outcome Enter would commit it with (and the host filter's, which counts failed
  // spans alone whatever the region says). Of a map that has its cells: an empty range has
  // a geometry and no grid.
  const describeRange = (
    range: CellRange,
    mapGeometry: MapGeometry,
    counted: { grid: LatencyGrid; timeGrid: TimeGrid; stats: DurationStats }
  ) => {
    const rangeSelection = resolveRegion(range, mapGeometry);
    // Failed spans alone: by the region's own clause, or the host's filter over it.
    const regionFailedOnly = Boolean(rangeSelection.failedOnly || (controlled && hostFailedOnly));
    const counts = getSelectionCounts({
      ...counted,
      selection: regionFailedOnly ? { ...rangeSelection, failedOnly: true } : rangeSelection,
    });
    return {
      fromMs: Date.parse(rangeSelection.from),
      toMs: Date.parse(rangeSelection.to),
      minDuration: rangeSelection.minDuration,
      maxDuration: rangeSelection.maxDuration,
      spans: counts.spans,
      failed: counts.failed,
      failedOnly: regionFailedOnly,
    };
  };

  // Over the selection's own bounds, which the host's condition uses, not over the cells it was
  // snapped to: after a resize those are not the same spans.
  const selectedCounts = useMemo(
    () =>
      grid && timeGrid && stats && displaySelection
        ? getSelectionCounts({
            grid,
            timeGrid,
            stats,
            // Under a host's failure filter the selection condition does not say failed
            // itself, but the query returns failed spans alone, and so must the counts.
            selection: failedOnly ? { ...displaySelection, failedOnly: true } : displaySelection,
          })
        : { spans: 0, failed: 0, estimated: false },
    [grid, timeGrid, stats, displaySelection, failedOnly]
  );

  // Stable, so renders that change nothing of the chart do not reach the memoized heatmap.
  const commitRange = useCallback(
    (requested: CellRange, label?: string, { ofSelection = false } = {}) => {
      if (!geometry) return;
      const range = clampRange(requested, geometry.bins, geometry.rows);
      const next = resolveRegion(range, geometry, { ofSelection });
      // The same cells about the same spans: nothing to commit, and neither is a move or a
      // resize that lands where it started, whatever the cells would be read as afresh. A
      // new region over the same cells about every span where the selection was about
      // failures (or the reverse) is a change.
      if (
        displaySelection &&
        committedRange &&
        isSameRange(range, committedRange) &&
        (ofSelection || Boolean(next.failedOnly) === Boolean(displaySelection.failedOnly))
      ) {
        return;
      }
      commit(label ? { ...next, label } : next);
    },
    [geometry, displaySelection, committedRange, commit, resolveRegion]
  );

  const clickCell = useCallback(
    (cell: Cell) => {
      if (!geometry || !onCellClick) return;
      const details = describeCell(cell);
      if (details.spans <= 0) return;
      onCellClick({
        ...geometry.rangeToSelection(
          { x0: cell.xi, x1: cell.xi + 1, y0: cell.yi, y1: cell.yi + 1 },
          failedOnly
        ),
        spans: details.spans,
        failed: details.failed,
      });
    },
    [geometry, onCellClick, describeCell, failedOnly]
  );

  // The map's wrapper takes the keyboard, and gives it up on focus loss or a pointer press.
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const commitGesture = useCallback(
    (range: CellRange, options?: { ofSelection?: boolean }) =>
      commitRange(range, undefined, options),
    [commitRange]
  );
  // Any press takes the keyboard cursor away, as a click takes the focus.
  const dropCursor = useCallback(() => setKeyboard(undefined), []);
  const { draft, isDrawing, isMoving, cancelGesture, resetGestures, overlayHandlers } =
    useSelectionGestures({
      container,
      layer,
      geometry,
      plot,
      committedRange,
      width,
      height,
      canDraw: canDrag,
      onCommitRange: commitGesture,
      onClickCell: clickCell,
      onPress: dropCursor,
    });

  // A new grid puts cells elsewhere: a cursor, an anchor or a move in progress would point at
  // cells that are no longer there, or past the new edge.
  useEffect(() => {
    setKeyboard(undefined);
    setHoverCell(undefined);
    resetGestures();
    setPendingCommit(undefined);
  }, [gridKey, resetGestures]);

  // The selection as the chart draws it, by what is on: a move, the keyboard, the selection.
  const highlight = draft ?? (keyboard ? getKeyboardRange(keyboard) : undefined) ?? committedRange;
  const overlayRange = draft ?? committedRange;

  const focusOperation = useCallback(
    (operation: LatencyMapOperation) =>
      onFocusOperation?.(operation, operationToEsqlCondition(operation)),
    [onFocusOperation]
  );

  // A band covers every column: its duration rows across the whole range.
  const selectBand = (band: DurationBand, label: string) => {
    if (!geometry) return;
    commitRange({ x0: 0, x1: geometry.bins, y0: band.lowRow, y1: band.highRow + 1 }, label);
  };

  const selectSlowest = (percentile: SlowestPercentile) => {
    if (!geometry || !stats) return;
    setChosenSlowest(percentile);
    commitRange(getSlowestRange(stats, percentile, geometry), getSlowestLabel(unit, percentile));
  };

  const changeFailedOnly = (next: boolean) => {
    outcomeChosen.current = true;
    if (controlled) {
      onFailedOnlyChange?.(next);
      // The host filter owns the outcome now: a selection condition still carrying the
      // failure clause of its own (a shared URL from before) is normalized out of it.
      if (displaySelection?.failedOnly) commit(withoutFailedOnly(displaySelection));
      return;
    }
    setLocalFailedOnly(next);
    if (displaySelection) {
      commit(
        next ? { ...displaySelection, failedOnly: true } : withoutFailedOnly(displaySelection)
      );
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!geometry || !isInteractive) return;
    if (event.key === 'Escape' && cancelGesture()) {
      event.preventDefault();
      return;
    }
    // The cursor shows with the first key: a click gives the map focus, and must not hide the
    // selection behind it.
    if (!keyboard && event.key === 'Enter') return;
    const start = keyboard ?? {
      cursor: committedRange
        ? { xi: committedRange.x0, yi: committedRange.y0 }
        : { xi: Math.floor(geometry.bins / 2), yi: Math.floor(LATENCY_MAP_INNER_ROWS / 2) },
    };
    // Shift is the keyboard's drag: without it the arrows only move the cursor.
    const keys = { key: event.key, shiftKey: canDrag && event.shiftKey };
    const result = reduceKeyboard(start, keys, geometry.bins, geometry.rows);
    if (!result.handled) return;
    event.preventDefault();
    if (result.action?.type === 'click') {
      // The pointer's click, from the keyboard: Enter on the bare cursor opens the cell.
      clickCell(result.action.cell);
      return;
    }
    if (result.action?.type === 'clear') {
      setKeyboard(undefined);
      if (displaySelection) commit(undefined);
      return;
    }
    if (result.action?.type === 'commit') {
      // Done selecting: the cursor would otherwise sit over the fresh selection as a
      // one-cell highlight. The next arrow key starts again from the selection's corner.
      setKeyboard(undefined);
      commitRange(result.action.range);
    } else {
      setKeyboard(result.state);
    }
  };

  // The keyboard listeners are added to the element, not as props, which jsx-a11y reads as a
  // static element taking events. They read the latest handler through a ref, so they are
  // added only once.
  const latestKeyDown = useRef(onKeyDown);
  latestKeyDown.current = onKeyDown;
  useEffect(() => {
    if (!layer) return;
    const handleKeyDown = (event: KeyboardEvent) => latestKeyDown.current(event);
    const handleFocusOut = (event: FocusEvent) => {
      if (!layer.contains(event.relatedTarget as Node | null)) setKeyboard(undefined);
    };
    layer.addEventListener('keydown', handleKeyDown);
    layer.addEventListener('focusout', handleFocusOut);
    return () => {
      layer.removeEventListener('keydown', handleKeyDown);
      layer.removeEventListener('focusout', handleFocusOut);
    };
  }, [layer]);

  // Stable, so renders that change nothing of the chart do not reach the memoized heatmap.
  const latestCommitRange = useRef(commitRange);
  latestCommitRange.current = commitRange;
  const onBrush = useCallback((range: CellRange) => latestCommitRange.current(range), []);

  // The keyboard's readout: the cursor's cell or, while Shift is extending a region, the whole
  // region - the bounds and counts that Enter would commit, as the summary will say them.
  const keyboardCell =
    geometry && grid && timeGrid && stats && keyboard
      ? keyboard.anchor
        ? describeRange(getKeyboardRange(keyboard), geometry, { grid, timeGrid, stats })
        : describeCell(keyboard.cursor)
      : undefined;
  const summary = stats
    ? i18n.translate('traceLatencyMap.summary', {
        defaultMessage:
          'Latency map of {count}, from {min} to {max}, with the slowest 1% from {p99}. Time runs left to right, duration bottom to top.',
        values: {
          count: getCountText(unit, stats.spans, sampled),
          min: formatDuration(stats.min),
          max: formatDuration(stats.max),
          p99: formatDuration(stats.p99),
        },
      })
    : '';

  const placeholder = css`
    width: 100%;
    height: ${height}px;
  `;
  let body: ReactNode;
  if (error) {
    body = (
      <KbnDangerCallout
        announceOnMount
        size="s"
        title={i18n.translate('traceLatencyMap.error', {
          defaultMessage: 'The latency map could not be loaded',
        })}
        data-test-subj="traceLatencyMapError"
      >
        {error.message}
      </KbnDangerCallout>
    );
  } else if (isEmpty) {
    body = (
      <EuiFlexGroup
        alignItems="center"
        justifyContent="center"
        responsive={false}
        css={placeholder}
        data-test-subj="traceLatencyMapEmpty"
      >
        <EuiText size="s" color="subdued">
          {unit === 'traces'
            ? i18n.translate('traceLatencyMap.emptyTraces', {
                defaultMessage: 'No traces in this time range.',
              })
            : i18n.translate('traceLatencyMap.emptySpans', {
                defaultMessage: 'No spans with a duration in this time range.',
              })}
        </EuiText>
      </EuiFlexGroup>
    );
  } else if (!geometry || !grid || !stats || !timeGrid) {
    body = (
      <EuiFlexGroup
        alignItems="center"
        justifyContent="center"
        responsive={false}
        css={placeholder}
        data-test-subj="traceLatencyMapLoading"
      >
        <EuiLoadingChart size="l" />
      </EuiFlexGroup>
    );
  } else {
    body = (
      <>
        {/* The map is the widget: the pointer draws, the keys select. Announced as one, unless
            there is nothing to do on it. */}
        <div
          ref={setLayer}
          role={isInteractive ? 'application' : undefined}
          tabIndex={isInteractive ? 0 : undefined}
          aria-label={getLayerLabel({ canDrag, canClick: Boolean(onCellClick) })}
          aria-busy={isLoading}
          css={css`
            position: relative;
            opacity: ${isLoading ? 0.5 : 1};
            /* While a region is being drawn the chart keeps its hands off the pointer:
               no tooltip trailing the drag, and no brush of its own. */
            ${isDrawing ? `[data-test-subj='traceLatencyMapChart'] { pointer-events: none; }` : ''}
            /* The chart shows a hand over its cells and has no setting for it, which invites a
               click the host turned off: its canvas is told otherwise. */
            ${clickOff ? `&, & canvas { cursor: ${canDrag ? 'crosshair' : 'default'}; }` : ''}
            &:focus-visible {
              outline: ${euiTheme.focus.width} solid ${euiTheme.colors.primary};
            }
          `}
          data-test-subj="traceLatencyMapLayer"
        >
          <LatencyHeatmap
            grid={grid}
            timeGrid={timeGrid}
            stats={stats}
            unit={unit}
            sampled={sampled}
            canClick={Boolean(onCellClick)}
            timeZone={timeZone}
            colors={colors}
            failedOnly={failedOnly}
            height={height}
            rightMargin={rightMargin}
            highlight={highlight}
            summary={summary}
            onBrush={canDrag ? onBrush : undefined}
            onCellClick={clickCell}
            onPlot={handlePlot}
            onCellHover={setHoverCell}
          />
          {focusedBands && bandGeometry && (
            <BandMarkers
              operationBands={focusedBands}
              geometry={bandGeometry}
              colors={colors}
              width={width}
              height={height}
              onSelectBand={canDrag ? selectBand : undefined}
            />
          )}
          {plot && !keyboard && (
            <SelectionOverlay
              geometry={geometry}
              rect={overlayRange && geometry.rangeToRect(overlayRange)}
              activeRect={activeRect}
              hoverRect={
                hoverCell && !draft && !isDrawing && !isMoving
                  ? geometry.rangeToRect({
                      x0: hoverCell.xi,
                      x1: hoverCell.xi + 1,
                      y0: hoverCell.yi,
                      y1: hoverCell.yi + 1,
                    })
                  : undefined
              }
              colors={colors}
              width={width}
              height={height}
              showHandles={!isDrawing}
              isMoving={isMoving}
              {...overlayHandlers}
            />
          )}
        </div>
        <EuiScreenReaderOnly>
          <div aria-live="polite" data-test-subj="traceLatencyMapAnnouncement">
            {keyboardCell
              ? // One message, so translations can reorder it; 'to', not a dash, which a
                // screen reader would skip.
                i18n.translate('traceLatencyMap.cellAnnouncement', {
                  defaultMessage:
                    '{fromTime} to {toTime}, {minDuration} to {maxDuration}, {count}{failedOnly, select, true {, failed only} other {}}',
                  values: {
                    fromTime: formatTimestamp(keyboardCell.fromMs, timeZone),
                    toTime: formatTimestamp(keyboardCell.toMs, timeZone),
                    minDuration: formatDuration(keyboardCell.minDuration),
                    maxDuration: formatDuration(keyboardCell.maxDuration),
                    count: getCountText(unit, keyboardCell.spans, sampled),
                    failedOnly: String(keyboardCell.failedOnly),
                  },
                })
              : ''}
          </div>
        </EuiScreenReaderOnly>
      </>
    );
  }

  // As text on the header's left, next to the statistics. Shown in the error state too:
  // the selection still filters the host's documents, so the way to clear it must not go
  // down with the map (the counts do, so they are left out).
  const selectionSummary = displaySelection && (geometry || error) && (
    <SelectionSummary
      selection={displaySelection}
      spans={grid ? selectedCounts.spans : undefined}
      failed={grid ? selectedCounts.failed : undefined}
      failedOnly={failedOnly}
      unit={unit}
      sampled={sampled || selectedCounts.estimated}
      timeZone={timeZone}
      actions={renderSelectionActions?.(
        displaySelection,
        selectionToEsqlCondition(displaySelection, { unit, scope: selectionCondition })
      )}
    />
  );

  // The slowest shortcut the committed selection matches, shown on the menu's button: the
  // percentile the user picked on the menu when several coincide on the same rows.
  const activeSlowest = useMemo(
    () =>
      committedRange && geometry && stats
        ? findSlowestPercentile(committedRange, stats, geometry, chosenSlowest)
        : undefined,
    [committedRange, geometry, stats, chosenSlowest]
  );

  return (
    <div
      ref={setContainer}
      css={css`
        position: relative;
      `}
      data-test-subj={dataTestSubj}
    >
      {/* One line for anything in flight: the map's own queries and the host's follow-up
          (the documents after a commit). Delayed as in the unified histogram, so fast
          queries never flash it. */}
      {(isUpdating || isLoading) && (
        <EuiDelayRender delay={500}>
          <EuiProgress
            size="xs"
            color="accent"
            position="absolute"
            css={{ zIndex: euiTheme.levels.content }}
            data-test-subj="traceLatencyMapProgressBar"
          />
        </EuiDelayRender>
      )}
      <MapHeader
        stats={isEmpty ? undefined : stats}
        failedCount={gridTotals?.failed}
        failedOnly={failedOnly}
        onFailedOnlyChange={changeFailedOnly}
        onSelectSlowest={canDrag ? selectSlowest : undefined}
        activeSlowest={activeSlowest}
        sampling={grid && !isEmpty ? sampling : undefined}
        isDisabled={!geometry || isEmpty}
        selectionSummary={selectionSummary || undefined}
        onClearSelection={selectionSummary ? () => commit(undefined) : undefined}
        operationsWithGroups={onFocusOperation ? mapBands?.operations : undefined}
        onFocusOperation={onFocusOperation ? focusOperation : undefined}
        focusedOperation={focusedOperation}
        onClearOperation={onClearOperation}
      />
      <EuiSpacer size="s" />
      {body}
      {geometry && !isEmpty && !error && (
        <>
          <EuiSpacer size="xs" />
          <LatencyMapLegend colors={colors} unit={unit} />
        </>
      )}
      {/* Under the legend, which stays where it is: the readout is the only thing that
          appears and goes with the cursor, and nothing renders below it. */}
      {keyboardCell && (
        <>
          <EuiSpacer size="xs" />
          <CellDetails {...keyboardCell} unit={unit} sampled={sampled} timeZone={timeZone} />
        </>
      )}
    </div>
  );
}
