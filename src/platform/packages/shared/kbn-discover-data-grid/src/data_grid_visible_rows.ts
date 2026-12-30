/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VirtualItem, Virtualizer } from '@tanstack/react-virtual';

export type RowVirtualizer = Virtualizer<HTMLDivElement, Element>;

/**
 * Pixels from the top of the scroll viewport to the top of the visible rows. The sticky header covers
 * as much of the view as it offsets the rows (`scrollMargin`). The top scroll padding is larger, since
 * it also leaves room for a cell's actions tab.
 */
export const getVisibleRowsTop = ({ scrollOffset, options }: RowVirtualizer): number =>
  (scrollOffset ?? 0) + options.scrollMargin;

/** Whether a row ends above the visible rows, so that a change of its height moves the content. */
export const endsAboveVisibleRows = (
  { end }: VirtualItem,
  _delta: number,
  virtualizer: RowVirtualizer
): boolean => end <= getVisibleRowsTop(virtualizer);

/** The first row that starts in view, or the row that spans the top of the view when no row starts in it. */
export const getFirstRowInView = (virtualizer: RowVirtualizer): VirtualItem | undefined => {
  const visibleRowsTop = getVisibleRowsTop(virtualizer);
  const visibleRowsBottom = (virtualizer.scrollOffset ?? 0) + (virtualizer.scrollRect?.height ?? 0);
  const items = virtualizer.getVirtualItems();
  return (
    items.find(({ start }) => start >= visibleRowsTop && start < visibleRowsBottom) ??
    items.find(({ start, end }) => start < visibleRowsTop && end > visibleRowsTop)
  );
};
