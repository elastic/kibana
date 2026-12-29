/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
} from '@tanstack/react-virtual';

import type { RowVirtualizer } from './data_grid_visible_rows';
import {
  endsAboveVisibleRows,
  getFirstRowInView,
  getVisibleRowsTop,
} from './data_grid_visible_rows';

const HEADER_HEIGHT = 30;
// As in the grid, the top scroll padding also leaves room for a cell's actions tab.
const CELL_ACTIONS_TAB_OVERHANG = 21;
const ROW_HEIGHT = 34;

const createRowVirtualizer = (scrollOffset: number, viewportHeight = 400): RowVirtualizer => {
  const virtualizer = new Virtualizer<HTMLDivElement, Element>({
    count: 100,
    getScrollElement: () => null,
    estimateSize: () => ROW_HEIGHT,
    scrollToFn: elementScroll,
    observeElementRect,
    observeElementOffset,
    scrollMargin: HEADER_HEIGHT,
    scrollPaddingStart: HEADER_HEIGHT + CELL_ACTIONS_TAB_OVERHANG,
    initialOffset: scrollOffset,
    initialRect: { width: 0, height: viewportHeight },
  });
  // Like the grid's render, reading the rows applies the initial offset and viewport height.
  virtualizer.getVirtualItems();
  return virtualizer;
};

describe('data grid visible rows', () => {
  it('puts the top of the visible rows below the sticky header', () => {
    expect(getVisibleRowsTop(createRowVirtualizer(100))).toBe(100 + HEADER_HEIGHT);
  });

  it('counts a row as above the visible rows only when it ends at or above their top', () => {
    // Row 3 starts exactly at the top of the visible rows.
    const virtualizer = createRowVirtualizer(3 * ROW_HEIGHT);
    const { measurementsCache } = virtualizer;

    expect(endsAboveVisibleRows(measurementsCache[2], 0, virtualizer)).toBe(true);
    expect(endsAboveVisibleRows(measurementsCache[3], 0, virtualizer)).toBe(false);
  });

  it('finds the first row that starts in view, or the row that spans the top when none does', () => {
    // Row 3 starts 7px above the visible rows, and row 4 starts 27px below their top.
    const scrollOffset = 3 * ROW_HEIGHT + 7;

    expect(getFirstRowInView(createRowVirtualizer(scrollOffset))?.index).toBe(4);
    // A 40px viewport shows only 10px of rows below the header, all of them in row 3.
    expect(getFirstRowInView(createRowVirtualizer(scrollOffset, 40))?.index).toBe(3);
  });
});
