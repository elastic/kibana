/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useRef, useState } from 'react';

import type { RowVirtualizer } from './data_grid_visible_rows';
import { getVisibleRowsTop } from './data_grid_visible_rows';

/** The row at the top of the grid's scroll viewport, by stable row ID. */
export interface DataGridScrollAnchor {
  readonly rowId: string;
  /** Pixels from the row's top to the top of the visible rows, below the header. 0 when the row starts there. */
  readonly offset: number;
}

interface UseDataGridScrollAnchorOptions {
  readonly rowIds: readonly string[];
  readonly estimatedRowHeight: number;
  readonly initialScrollAnchor: DataGridScrollAnchor | undefined;
  readonly onScrollAnchorChange: ((anchor: DataGridScrollAnchor) => void) | undefined;
}

/** Row virtualizer options. */
interface DataGridScrollAnchorOptions {
  readonly initialOffset: number;
  readonly estimateSize: (index: number) => number;
  readonly onChange: (virtualizer: RowVirtualizer) => void;
}

/**
 * Starts the grid at its initial scroll anchor and reports the anchor as the grid scrolls, through
 * the row virtualizer options it returns.
 */
export const useDataGridScrollAnchor = ({
  rowIds,
  estimatedRowHeight,
  initialScrollAnchor,
  onScrollAnchorChange,
}: UseDataGridScrollAnchorOptions): DataGridScrollAnchorOptions => {
  // Read once: the grid starts at the anchor, and a later anchor never scrolls it. No row above the
  // anchor is measured yet, so the anchor's start is the sum of their estimates. The header's height
  // is not known yet and does not matter: it is both the scroll margin and the scroll padding.
  const [{ initialOffset, startAnchor }] = useState(() => {
    const anchorIndex = initialScrollAnchor ? rowIds.indexOf(initialScrollAnchor.rowId) : -1;
    if (initialScrollAnchor && anchorIndex >= 0) {
      return {
        initialOffset: anchorIndex * estimatedRowHeight + initialScrollAnchor.offset,
        startAnchor: initialScrollAnchor,
      };
    }
    const [firstRowId] = rowIds;
    return {
      initialOffset: 0,
      startAnchor: firstRowId === undefined ? undefined : { rowId: firstRowId, offset: 0 },
    };
  });

  // The anchor's row is estimated at least as tall as the offset into it, so that the grid starts
  // inside it. Its measured height then extends below the top of the visible rows, instead of being
  // compensated as the height of a row above them.
  const estimateSize = useCallback(
    (index: number) =>
      startAnchor && rowIds[index] === startAnchor.rowId
        ? Math.max(estimatedRowHeight, startAnchor.offset + 1)
        : estimatedRowHeight,
    [estimatedRowHeight, rowIds, startAnchor]
  );

  // Only changes are reported, so the place the grid starts at is not.
  const reportedScrollAnchorRef = useRef(startAnchor);
  const onChange = (virtualizer: RowVirtualizer) => {
    if (!onScrollAnchorChange) {
      return;
    }
    const visibleRowsTop = getVisibleRowsTop(virtualizer);
    const item = virtualizer.getVirtualItemForOffset(visibleRowsTop);
    const rowId = item && rowIds[item.index];
    if (!item || rowId === undefined) {
      return;
    }
    const offset = visibleRowsTop - item.start;
    const reported = reportedScrollAnchorRef.current;
    if (reported?.rowId === rowId && reported.offset === offset) {
      return;
    }
    reportedScrollAnchorRef.current = { rowId, offset };
    onScrollAnchorChange({ rowId, offset });
  };

  return { initialOffset, estimateSize, onChange };
};
