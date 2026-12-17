/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, FocusEvent, KeyboardEvent, RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { SerializedStyles } from '@emotion/react';
import { keys, tabularCopyMarkers } from '@elastic/eui';
import { tabbable } from 'tabbable';

import type { DataGridCellAddress, DataGridCommandResult } from './data_grid_api';
import { DataGridCellActions } from './data_grid_cell_actions';
import type { DataGridDetailsBoundary, DataGridDetailsCloseFocus } from './data_grid_cell_details';
import { DataGridCellDetails } from './data_grid_cell_details';
import type { DataGridColumn } from './data_grid_column';
import {
  NO_CELL_ACTIONS,
  getDataGridCellActions,
  getDataGridCellActivation,
  getDataGridCellTextValue,
  hasDataGridCellDetails,
  isDataGridControlColumn,
  isDataGridRowHeaderColumn,
  mayShowDataGridCellActions,
  renderDataGridCell,
  renderDataGridCellDetails,
} from './data_grid_column';
import { areDataGridCellAddressesEqual, getDataGridNavigationIntent } from './data_grid_navigation';

interface DataGridCellProps<TRow extends object> {
  readonly address: DataGridCellAddress;
  readonly row: TRow;
  readonly displayIndex: number;
  readonly column: DataGridColumn<TRow>;
  readonly value: unknown;
  readonly columnIndex: number;
  readonly rowIds: readonly string[];
  readonly columnIds: readonly string[];
  readonly activeCell: DataGridCellAddress | null;
  readonly isDetailsOpen: boolean;
  readonly cellStyles: SerializedStyles;
  readonly focusCell: (address: DataGridCellAddress) => Promise<DataGridCommandResult>;
  readonly registerCell: (
    address: DataGridCellAddress,
    element: HTMLDivElement | null,
    ownedOverlay?: HTMLElement | null
  ) => void;
  readonly activateFocusedCell: (address: DataGridCellAddress) => void;
  readonly setDetailsCell: (address: DataGridCellAddress | null) => void;
  readonly getDetailsBoundary: () => DataGridDetailsBoundary | undefined;
  /** The grid's scroll container, which holds the details' boundary. */
  readonly detailsContainerRef: RefObject<HTMLDivElement>;
  readonly announce: (message: string) => void;
  readonly announceCopySuccess: () => void;
  readonly announceCopyFailure: () => void;
  readonly announceCopyNoValue: () => void;
  readonly announceCellContentEntered: () => void;
  readonly contentEntryHintId: string;
  readonly detailsEntryHintId: string;
  readonly activationHintId: string;
}

/** Where focus is, relative to the cell: elsewhere, on the gridcell, or inside its content. */
type CellFocus = 'outside' | 'cell' | 'content';

const hasExplicitTextSelection = (): boolean => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().length > 0);
};

// Returns the tab stop after (or before) the one holding the target, wrapping around the cell.
const getWrappedTabStop = (
  tabStops: ReadonlyArray<HTMLElement | SVGElement>,
  target: Node,
  backwards: boolean
): HTMLElement | SVGElement => {
  const ownIndex = tabStops.findIndex((tabStop) => tabStop === target);
  const currentIndex =
    ownIndex >= 0 ? ownIndex : tabStops.findLastIndex((tabStop) => tabStop.contains(target));
  const start = currentIndex >= 0 ? currentIndex : backwards ? 0 : -1;
  const step = backwards ? -1 : 1;
  return tabStops[(start + step + tabStops.length) % tabStops.length];
};

export const DataGridCell = <TRow extends object>({
  address,
  row,
  displayIndex,
  column,
  value,
  columnIndex,
  rowIds,
  columnIds,
  activeCell,
  isDetailsOpen,
  cellStyles,
  focusCell,
  registerCell,
  activateFocusedCell,
  setDetailsCell,
  getDetailsBoundary,
  detailsContainerRef,
  announce,
  announceCopySuccess,
  announceCopyFailure,
  announceCopyNoValue,
  announceCellContentEntered,
  contentEntryHintId,
  detailsEntryHintId,
  activationHintId,
}: DataGridCellProps<TRow>): React.ReactElement => {
  const { rowId, columnId } = address;
  const stableAddress = useMemo(() => ({ rowId, columnId }), [columnId, rowId]);
  const isActive = areDataGridCellAddressesEqual(activeCell, stableAddress);
  const cellRef = useRef<HTMLDivElement | null>(null);
  const detailsPanelRef = useRef<HTMLElement | null>(null);
  // Removing the cell with focus in its details loses that focus, so the details count as the cell's.
  const registerCellElement = useCallback(
    (element: HTMLDivElement | null) => {
      cellRef.current = element;
      registerCell(stableAddress, element, detailsPanelRef.current);
    },
    [registerCell, stableAddress]
  );
  const [hasContentTabStops, setHasContentTabStops] = useState(false);
  const [cellFocus, setCellFocus] = useState<CellFocus>('outside');
  const [isHovered, setIsHovered] = useState(false);
  // Focus on the cell or inside its content, such as a clicked link, makes it the active cell. Focus
  // on the cell itself checks for tab stops, so the cell can describe how to enter its content.
  const onFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      activateFocusedCell(stableAddress);
      const isCellFocused = event.target === event.currentTarget;
      if (isCellFocused) {
        setHasContentTabStops(tabbable(event.currentTarget).length > 0);
      }
      setCellFocus(isCellFocused ? 'cell' : 'content');
    },
    [activateFocusedCell, stableAddress]
  );
  // The details are portalled, so focus moving into them does not leave the cell.
  const onBlur = useCallback(({ relatedTarget }: FocusEvent<HTMLDivElement>) => {
    if (
      relatedTarget instanceof Node &&
      (cellRef.current?.contains(relatedTarget) || detailsPanelRef.current?.contains(relatedTarget))
    ) {
      return;
    }
    setCellFocus('outside');
  }, []);

  const cellContext = useMemo(
    () => ({ row, ...stableAddress, displayIndex }),
    [displayIndex, row, stableAddress]
  );

  // Actions are looked up only for the cells that show them: the hovered and focused cells, and
  // the cell whose details are open.
  const mayShowActions = mayShowDataGridCellActions(column);
  const hasDetails = hasDataGridCellDetails(column);
  const activate = getDataGridCellActivation(column);
  const showsActions = mayShowActions && (isHovered || cellFocus !== 'outside' || isDetailsOpen);
  const actions = useMemo(
    () => (showsActions ? getDataGridCellActions(column, cellContext, value) : NO_CELL_ACTIONS),
    [cellContext, column, showsActions, value]
  );
  const hasActionControls = showsActions && (actions.length > 0 || hasDetails);
  const onMouseEnter = useCallback(() => setIsHovered(true), []);
  const onMouseLeave = useCallback(() => setIsHovered(false), []);

  const returnFocusToCell = useCallback(() => {
    void focusCell(stableAddress);
  }, [focusCell, stableAddress]);
  // Removing the focused action, or the whole toolbar with it, leaves focus on the document body,
  // outside the grid. This runs in the commit that removes it, before the blur that Chromium fires
  // for the removal updates the focus state.
  useLayoutEffect(() => {
    if (cellFocus === 'content' && document.activeElement === document.body) {
      returnFocusToCell();
    }
  }, [actions, cellFocus, returnFocusToCell]);
  const focusOnCloseRef = useRef<DataGridDetailsCloseFocus>('none');
  const openDetails = useCallback(
    () => setDetailsCell(stableAddress),
    [setDetailsCell, stableAddress]
  );
  // Removing the details with focus in them fires no blur event, so closing them sets where focus
  // goes: back to the cell, or, after a pointer down outside the cell, wherever that put it.
  const closeDetails = useCallback(
    (focus: DataGridDetailsCloseFocus) => {
      focusOnCloseRef.current = focus;
      setCellFocus(focus === 'none' ? 'outside' : 'cell');
      setDetailsCell(null);
    },
    [setDetailsCell]
  );
  const closeDetailsAndRestoreFocus = useCallback(() => closeDetails('cell'), [closeDetails]);
  // Focus returns to the cell once the details' focus lock is gone. The cell's row stays rendered
  // while it is active, so focusing it scrolls it into view, unless it is to stay where it is.
  useLayoutEffect(() => {
    if (isDetailsOpen) {
      return;
    }
    const { current: focus } = focusOnCloseRef;
    focusOnCloseRef.current = 'none';
    if (focus === 'cell') {
      returnFocusToCell();
    } else if (focus === 'cellInPlace') {
      cellRef.current?.focus({ preventScroll: true });
    }
  }, [isDetailsOpen, returnFocusToCell]);

  const onCopy = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || hasExplicitTextSelection()) {
        return;
      }

      try {
        const textValue = getDataGridCellTextValue(column, cellContext, value);
        // A control cell has no value.
        if (textValue === undefined) {
          announceCopyNoValue();
          return;
        }
        event.clipboardData.setData('text/plain', textValue);
        event.preventDefault();
        announceCopySuccess();
      } catch {
        announceCopyFailure();
      }
    },
    [announceCopyFailure, announceCopyNoValue, announceCopySuccess, cellContext, column, value]
  );
  // Inside the content, Escape and F2 return to the cell and Tab wraps among the cell's tab stops.
  // Unhandled keys, and Tab in content without tab stops, are left to the grid and browser.
  const onContentKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const { key, shiftKey, target, currentTarget: cellElement } = event;
      if (event.defaultPrevented || !(target instanceof Node) || !cellElement.contains(target)) {
        return;
      }

      if (key === keys.ESCAPE || key === keys.F2) {
        event.preventDefault();
        event.stopPropagation();
        void focusCell(stableAddress);
        return;
      }
      if (key !== keys.TAB) {
        return;
      }
      const tabStops = tabbable(cellElement);
      if (tabStops.length === 0) {
        return;
      }
      event.preventDefault();
      getWrappedTabStop(tabStops, target, shiftKey).focus();
    },
    [focusCell, stableAddress]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) {
        onContentKeyDown(event);
        return;
      }

      if (event.key === keys.ENTER && hasDetails) {
        event.preventDefault();
        openDetails();
        return;
      }
      // Enter or Space activates the cell, as it would press a button. Focus stays on the cell, so the
      // result is announced.
      if (activate && (event.key === keys.ENTER || event.key === keys.SPACE)) {
        event.preventDefault();
        announce(activate(cellContext));
        return;
      }
      if (event.key === keys.ENTER || event.key === keys.F2) {
        if (hasActionControls) {
          // Expands the toolbar synchronously so tabbable() below can find its action buttons.
          flushSync(() => setCellFocus('content'));
        }
        const [firstTabStop] = tabbable(event.currentTarget);
        if (firstTabStop) {
          event.preventDefault();
          firstTabStop.focus();
          announceCellContentEntered();
        }
        return;
      }

      const navigationIntent = getDataGridNavigationIntent(
        { rowIds, columnIds },
        stableAddress,
        event.key,
        event.ctrlKey || event.metaKey
      );
      if (!navigationIntent.handled) {
        return;
      }

      event.preventDefault();
      if (navigationIntent.target) {
        void focusCell(navigationIntent.target);
      }
    },
    [
      activate,
      announce,
      announceCellContentEntered,
      cellContext,
      columnIds,
      focusCell,
      hasActionControls,
      hasDetails,
      onContentKeyDown,
      openDetails,
      rowIds,
      stableAddress,
    ]
  );

  const content = renderDataGridCell(column, cellContext, value);
  const contentId = useId();
  // Describes what Enter does: activate the cell, open its details, or move into its content and
  // actions.
  let enterHintId: string | undefined;
  if (activate) {
    enterHintId = activationHintId;
  } else if (hasDetails) {
    enterHintId = detailsEntryHintId;
  } else if (hasContentTabStops || hasActionControls) {
    enterHintId = contentEntryHintId;
  }
  // Control cells are left out of copied text. Other cells end with the tab or newline that separates
  // them from the next cell in it.
  const isControl = isDataGridControlColumn(column);
  const copySeparator =
    columnIndex === columnIds.length - 1
      ? tabularCopyMarkers.hiddenNewline
      : tabularCopyMarkers.hiddenTab;

  return (
    <div
      ref={registerCellElement}
      role={isDataGridRowHeaderColumn(column) ? 'rowheader' : 'gridcell'}
      tabIndex={isActive ? 0 : -1}
      aria-colindex={columnIndex + 1}
      // An expanded toolbar is part of the cell, so a cell that may show one is named from its
      // content alone.
      aria-labelledby={mayShowActions ? contentId : undefined}
      aria-describedby={enterHintId}
      css={cellStyles}
      onFocus={onFocus}
      onBlur={onBlur}
      onCopy={onCopy}
      onKeyDown={onKeyDown}
      onMouseEnter={mayShowActions ? onMouseEnter : undefined}
      onMouseLeave={mayShowActions ? onMouseLeave : undefined}
    >
      {isControl && tabularCopyMarkers.hiddenNoCopyBoundary}
      {mayShowActions ? <div id={contentId}>{content}</div> : content}
      {hasActionControls && (
        <DataGridCellActions
          actions={actions}
          hasDetails={hasDetails}
          isInteracting={cellFocus === 'content'}
          isDetailsOpen={isDetailsOpen}
          cellRef={cellRef}
          onOpenDetails={openDetails}
          onCloseDetails={closeDetailsAndRestoreFocus}
          onReturnFocusToCell={returnFocusToCell}
          getBoundary={getDetailsBoundary}
        />
      )}
      {isControl ? tabularCopyMarkers.hiddenNoCopyBoundary : copySeparator}
      {isDetailsOpen && (
        <DataGridCellDetails
          cellRef={cellRef}
          containerRef={detailsContainerRef}
          panelRef={detailsPanelRef}
          actions={actions}
          getBoundary={getDetailsBoundary}
          onClose={closeDetails}
        >
          {renderDataGridCellDetails(column, cellContext, value)}
        </DataGridCellDetails>
      )}
    </div>
  );
};
