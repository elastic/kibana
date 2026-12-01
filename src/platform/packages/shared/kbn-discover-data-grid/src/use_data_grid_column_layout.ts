/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PointerEvent, RefObject } from 'react';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { DataGridColumn } from './data_grid_column';
import { getDataGridColumnSizing } from './data_grid_column';
import type { DataGridColumnWidths } from './data_grid_column_sizing';
import {
  MINIMUM_RESIZED_COLUMN_WIDTH,
  resolveDataGridColumnWidths,
} from './data_grid_column_sizing';

/** Custom properties through which the header row and every body row share one column layout. */
export const DATA_GRID_COLUMNS_PROPERTY = '--kbn-data-grid-columns';
export const DATA_GRID_INLINE_SIZE_PROPERTY = '--kbn-data-grid-inline-size';

const NO_OVERRIDES: DataGridColumnWidths = {};

interface ResizeGesture {
  readonly columnId: string;
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly direction: 1 | -1;
  width: number;
}

// The inline size left for columns: the content box, without a vertical scrollbar. Unlike
// `clientWidth`, it keeps fractions, so whole-pixel columns never overflow it.
const getAvailableWidth = (element: HTMLElement): number =>
  element.getBoundingClientRect().width - (element.offsetWidth - element.clientWidth);

const applyColumnLayout = (element: HTMLElement, widths: readonly number[]): void => {
  element.style.setProperty(
    DATA_GRID_COLUMNS_PROPERTY,
    widths.map((width) => `${width}px`).join(' ')
  );
  element.style.setProperty(
    DATA_GRID_INLINE_SIZE_PROPERTY,
    `${widths.reduce((total, width) => total + width, 0)}px`
  );
};

interface UseDataGridColumnLayoutOptions<TRow extends object> {
  readonly columns: ReadonlyArray<DataGridColumn<TRow>>;
  readonly onColumnWidthsChange: ((columnWidths: DataGridColumnWidths) => void) | undefined;
  readonly gridRef: RefObject<HTMLDivElement>;
}

export interface DataGridColumnResizeHandlers {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: () => void;
  readonly onLostPointerCapture: () => void;
}

/**
 * Resolves the column widths for the grid's own inline size and applies them to the grid element,
 * and implements pointer resizing: a drag previews its width and commits it once, when the gesture
 * ends.
 *
 * Resizes and drags apply the layout directly to the grid element rather than through React state,
 * so that a resized grid is painted with its new widths in the same frame, and neither a resize nor a
 * drag renders the grid.
 */
export const useDataGridColumnLayout = <TRow extends object>({
  columns,
  onColumnWidthsChange,
  gridRef,
}: UseDataGridColumnLayoutOptions<TRow>) => {
  // Widths committed by resizing, which take precedence over the columns' sizing.
  const [overrides, setOverrides] = useState<DataGridColumnWidths>(NO_OVERRIDES);
  const sizingEntries = useMemo(
    () => columns.map((column) => ({ id: column.id, sizing: getDataGridColumnSizing(column) })),
    [columns]
  );

  const inputsRef = useRef({ sizingEntries, overrides, availableWidth: 0 });
  const appliedWidthsRef = useRef<readonly number[]>([]);
  const gestureRef = useRef<ResizeGesture | null>(null);

  // Applies the layout for the latest inputs, with the dragged width while a gesture previews it.
  const applyLayout = useCallback(() => {
    const grid = gridRef.current;
    if (!grid) {
      return;
    }
    const { sizingEntries: entries, overrides: committed, availableWidth } = inputsRef.current;
    const gesture = gestureRef.current;
    const widths = resolveDataGridColumnWidths(
      entries,
      gesture ? { ...committed, [gesture.columnId]: gesture.width } : committed,
      availableWidth
    );
    applyColumnLayout(grid, widths);
    appliedWidthsRef.current = widths;
  }, [gridRef]);

  useLayoutEffect(() => {
    inputsRef.current.sizingEntries = sizingEntries;
    inputsRef.current.overrides = overrides;
    applyLayout();
  }, [applyLayout, overrides, sizingEntries]);

  // The observer's callback runs after layout and before paint, so applying the layout there keeps
  // the frame in which the grid resized from being painted with the previous widths.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) {
      return;
    }
    const measure = () => {
      inputsRef.current.availableWidth = getAvailableWidth(grid);
      applyLayout();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [applyLayout, gridRef]);

  const endGesture = useCallback(() => {
    gestureRef.current = null;
    applyLayout();
  }, [applyLayout]);

  // Capture is also lost after a gesture ends normally, when there is nothing left to cancel.
  const cancelGesture = useCallback(() => {
    if (gestureRef.current) {
      endGesture();
    }
  }, [endGesture]);

  const getResizeHandlers = useCallback(
    (columnId: string): DataGridColumnResizeHandlers => ({
      onPointerDown: (event) => {
        const grid = gridRef.current;
        const columnIndex = inputsRef.current.sizingEntries.findIndex(({ id }) => id === columnId);
        if (event.button !== 0 || !grid || columnIndex < 0) {
          return;
        }
        // Keeps DOM focus, and with it the logical active cell, where it is, and avoids selecting text.
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const startWidth = appliedWidthsRef.current[columnIndex];
        gestureRef.current = {
          columnId,
          pointerId: event.pointerId,
          startX: event.clientX,
          startWidth,
          direction: getComputedStyle(grid).direction === 'rtl' ? -1 : 1,
          width: startWidth,
        };
      },
      onPointerMove: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.pointerId !== event.pointerId) {
          return;
        }
        gesture.width = Math.max(
          Math.round(gesture.startWidth + (event.clientX - gesture.startX) * gesture.direction),
          MINIMUM_RESIZED_COLUMN_WIDTH
        );
        applyLayout();
      },
      onPointerUp: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.pointerId !== event.pointerId) {
          return;
        }
        endGesture();
        if (gesture.width === gesture.startWidth) {
          return;
        }
        const nextWidths = { ...inputsRef.current.overrides, [gesture.columnId]: gesture.width };
        setOverrides(nextWidths);
        onColumnWidthsChange?.(nextWidths);
      },
      onPointerCancel: cancelGesture,
      onLostPointerCapture: cancelGesture,
    }),
    [applyLayout, cancelGesture, endGesture, gridRef, onColumnWidthsChange]
  );

  const isColumnResizable = useCallback(
    (columnIndex: number): boolean => sizingEntries[columnIndex]?.sizing.resizable ?? false,
    [sizingEntries]
  );

  return { getResizeHandlers, isColumnResizable };
};
