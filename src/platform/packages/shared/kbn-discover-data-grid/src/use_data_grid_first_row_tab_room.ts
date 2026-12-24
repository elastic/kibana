/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** Set on the grid element while its rows paint over its header. */
export const ROWS_OVER_HEADER_ATTRIBUTE = 'data-rows-over-header';

/** Set on the grid element while it lends room above its first row. */
export const ROOM_ABOVE_ATTRIBUTE = 'data-room-above';

interface UseDataGridFirstRowTabRoomOptions {
  readonly gridRef: RefObject<HTMLDivElement>;
  readonly isHeaderHidden: boolean;
  readonly hasRows: boolean;
}

interface DataGridFirstRowTabRoom {
  /**
   * Checks the grid's scroll position, and whether it shows all its rows. The grid calls it whenever
   * its row virtualizer, its header, its rows or its size change.
   */
  readonly updateFirstRowTabRoom: () => void;
}

/**
 * Makes room for the actions tab of a cell in the grid's first row, which shows above the cell.
 * The grid element's attributes make the room without rendering the rows.
 * - A grid with a visible header raises its rows over the header while it is scrolled to the very
 *   top, when no row is under the header, so the tab shows over the header.
 * - A grid without a visible header lends room above its first row while it shows all its rows. The
 *   grid's styles borrow the room from above the grid.
 */
export const useDataGridFirstRowTabRoom = ({
  gridRef,
  isHeaderHidden,
  hasRows,
}: UseDataGridFirstRowTabRoomOptions): DataGridFirstRowTabRoom => {
  const canRaise = !isHeaderHidden;
  // A grid without rows has no tab to lend room to, and the room would stretch its own focus ring.
  const canLend = isHeaderHidden && hasRows;
  // Read through a ref, since the grid's size observer keeps the check it was given first.
  const roomRef = useRef({ canRaise, canLend });
  useLayoutEffect(() => {
    roomRef.current = { canRaise, canLend };
  }, [canLend, canRaise]);

  const updateFirstRowTabRoom = useCallback(() => {
    const { current: gridElement } = gridRef;
    if (!gridElement) {
      return;
    }
    const { current: room } = roomRef;
    gridElement.toggleAttribute(
      ROWS_OVER_HEADER_ATTRIBUTE,
      room.canRaise && gridElement.scrollTop === 0
    );
    // The room adds the same height to the grid's scroll height and to its client height, so whether
    // the rows fit does not depend on it.
    gridElement.toggleAttribute(
      ROOM_ABOVE_ATTRIBUTE,
      room.canLend && gridElement.scrollHeight <= gridElement.clientHeight
    );
  }, [gridRef]);

  return { updateFirstRowTabRoom };
};
