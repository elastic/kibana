/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, MutableRefObject, ReactNode, RefObject } from 'react';
import { css } from '@emotion/react';
import type { PopoverAnchorPosition, UseEuiTheme } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiPopover,
  EuiToolTip,
  euiFontSize,
  keys,
  useEuiMemoizedStyles,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DataGridCellAction } from './data_grid_column';

/**
 * The part of the viewport, in viewport coordinates, where the grid shows its cells. The details
 * open over the part of their cell inside it, and keep inside it sideways.
 */
export type DataGridDetailsBoundary = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>;

/**
 * Where focus goes when the details close: to the cell, scrolled into view or left where it is, or
 * nowhere, when a pointer down outside them has already put it elsewhere.
 */
export type DataGridDetailsCloseFocus = 'cell' | 'cellInPlace' | 'none';

interface DataGridCellDetailsProps {
  readonly cellRef: RefObject<HTMLDivElement>;
  /** The grid's scroll container, which holds the boundary. */
  readonly containerRef: RefObject<HTMLDivElement>;
  readonly panelRef: MutableRefObject<HTMLElement | null>;
  readonly actions: readonly DataGridCellAction[];
  readonly getBoundary: () => DataGridDetailsBoundary | undefined;
  readonly onClose: (focus: DataGridDetailsCloseFocus) => void;
  readonly children: ReactNode;
}

/** Distances in from the window's top, right, bottom and left edges. */
type DataGridDetailsInsets = [number, number, number, number];

interface DataGridCellDetailsPlacement {
  /** Keeps the details inside the window, and inside the boundary sideways. */
  readonly buffer: DataGridDetailsInsets;
  /** Where in the cell, from its top, the details open over it. */
  readonly anchorInset: number;
  readonly anchorPosition: PopoverAnchorPosition;
  readonly inlineSize: number;
  readonly maxBlockSize: number;
}

// Keys that would move the grid.
const NAVIGATION_KEYS = new Set<string>([
  keys.ARROW_UP,
  keys.ARROW_DOWN,
  keys.ARROW_LEFT,
  keys.ARROW_RIGHT,
  keys.HOME,
  keys.END,
  keys.PAGE_UP,
  keys.PAGE_DOWN,
]);

const EDGE_INSET = 4;
const MIN_INLINE_SIZE = 400;
const MAX_BLOCK_SIZE = 400;

// The details open over the part of their cell in view, from its inline start: down from its top,
// unless there is more room up from its bottom, which is at least half the window however tall the
// cell is. Above and below, they keep inside the window, as a popover does, so that a short grid
// has room for them too, and they are no taller than the room on the side they open to, so that
// they stay inside it even when their content grows. They are as wide as the cell, and wide enough
// to read in a narrow one, and keep inside the boundary sideways.
const getPlacement = (
  cell: HTMLElement,
  boundary: DataGridDetailsBoundary
): DataGridCellDetailsPlacement => {
  const { clientWidth, clientHeight } = document.documentElement;
  const cellRect = cell.getBoundingClientRect();
  const isRtl = getComputedStyle(cell).direction === 'rtl';
  // The part of the cell in view is inside both the boundary and the window.
  const minTop = Math.max(boundary.top, 0) + EDGE_INSET;
  const maxBottom = Math.min(boundary.bottom, clientHeight) - EDGE_INSET;
  const top = Math.max(cellRect.top, minTop);
  const bottom = Math.max(Math.min(cellRect.bottom, maxBottom), top);
  const roomDown = clientHeight - EDGE_INSET - top;
  const roomUp = bottom - EDGE_INSET;
  const opensDown = roomDown >= Math.min(roomUp, MAX_BLOCK_SIZE);

  return {
    // EuiPopover, given no container, measures the buffer from the window's edges.
    buffer: [
      EDGE_INSET,
      clientWidth - boundary.right + EDGE_INSET,
      EDGE_INSET,
      boundary.left + EDGE_INSET,
    ],
    anchorInset: (opensDown ? top : bottom) - cellRect.top,
    anchorPosition: `${opensDown ? 'down' : 'up'}${isRtl ? 'Right' : 'Left'}`,
    inlineSize: Math.min(
      Math.max(cellRect.width, MIN_INLINE_SIZE),
      Math.max(boundary.right - boundary.left - 2 * EDGE_INSET, 0)
    ),
    maxBlockSize: Math.min(MAX_BLOCK_SIZE, opensDown ? roomDown : roomUp),
  };
};

/**
 * A cell's details: a popover with the consumer's content and every action of the cell with its
 * label. It opens over its cell, follows it while the grid scrolls, closes once the cell is out of
 * view, and contains focus and keys.
 */
export const DataGridCellDetails = ({
  cellRef,
  containerRef,
  panelRef,
  actions,
  getBoundary,
  onClose,
  children,
}: DataGridCellDetailsProps): React.ReactElement => {
  const styles = useEuiMemoizedStyles(getDataGridCellDetailsStyles);
  const bodyId = useGeneratedHtmlId({ prefix: 'dataGridCellDetailsBody' });
  // Measured before the details are first painted.
  const [placement, setPlacement] = useState<DataGridCellDetailsPlacement>();
  useLayoutEffect(() => {
    const { current: cell } = cellRef;
    const boundary = getBoundary();
    if (cell && boundary) {
      setPlacement(getPlacement(cell, boundary));
    }
  }, [cellRef, getBoundary]);

  // Once the grid scrolls the cell out of the boundary, the details close, and focus stays on the
  // cell without scrolling it back.
  useEffect(() => {
    const { current: container } = containerRef;
    if (!container) {
      return;
    }
    const closeOnceOutOfView = () => {
      const { current: cell } = cellRef;
      const boundary = getBoundary();
      if (!cell || !boundary) {
        return;
      }
      const { top, right, bottom, left } = cell.getBoundingClientRect();
      if (
        bottom <= boundary.top ||
        top >= boundary.bottom ||
        right <= boundary.left ||
        left >= boundary.right
      ) {
        onClose('cellInPlace');
      }
    };
    container.addEventListener('scroll', closeOnceOutOfView);
    return () => container.removeEventListener('scroll', closeOnceOutOfView);
  }, [cellRef, containerRef, getBoundary, onClose]);

  const setPanelRef = useCallback(
    (element: HTMLElement | null) => {
      panelRef.current = element;
    },
    [panelRef]
  );
  const closeAndFocusCell = useCallback(() => onClose('cell'), [onClose]);
  // Keys never leave the details: Escape closes them, and navigation keys keep their default
  // behavior, such as scrolling the details, without moving the grid or reaching its host.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === keys.ESCAPE) {
        event.preventDefault();
        event.stopPropagation();
        onClose('cell');
        return;
      }
      if (NAVIGATION_KEYS.has(event.key)) {
        event.stopPropagation();
      }
    },
    [onClose]
  );
  // The cell's own controls, such as its Expand button, handle their clicks themselves. Closing the
  // details returns focus to the cell, so the popover's own focus return is off.
  const focusTrapProps = useMemo(
    () => ({
      returnFocus: false,
      clickOutsideDisables: false,
      onClickOutside: ({ target }: Event) => {
        if (target instanceof Node && cellRef.current?.contains(target)) {
          return;
        }
        onClose('none');
      },
    }),
    [cellRef, onClose]
  );
  const closeLabel = i18n.translate('discoverDataGrid.cellDetails.closeAriaLabel', {
    defaultMessage: 'Close cell details',
  });

  return (
    // Spans the cell's width where the details open, so that the popover opens over the cell.
    <div css={styles.anchor} style={{ insetBlockStart: placement?.anchorInset }}>
      {placement && (
        <EuiPopover
          isOpen
          button={<span />}
          closePopover={closeAndFocusCell}
          display="block"
          anchorPosition={placement.anchorPosition}
          attachToAnchor
          offset={0}
          repositionToCrossAxis={false}
          repositionOnScroll
          buffer={placement.buffer}
          panelPaddingSize="none"
          panelProps={{
            'data-test-subj': 'discoverDataGridCellDetails',
            tabIndex: -1,
            css: { inlineSize: placement.inlineSize },
          }}
          panelRef={setPanelRef}
          // Focus starts on the body, which scrolls, so that keys such as Page Down scroll it.
          initialFocus={`[id="${bodyId}"]`}
          focusTrapProps={focusTrapProps}
          aria-label={i18n.translate('discoverDataGrid.cellDetails.dialogAriaLabel', {
            defaultMessage: 'Cell details',
          })}
          onKeyDown={onKeyDown}
        >
          <div
            id={bodyId}
            tabIndex={-1}
            css={styles.body}
            style={{ maxBlockSize: placement.maxBlockSize }}
            data-test-subj="discoverDataGridCellDetailsBody"
          >
            <div css={styles.content}>
              <div css={styles.children}>{children}</div>
              <EuiToolTip content={closeLabel} disableScreenReaderOutput repositionOnScroll>
                <EuiButtonIcon
                  aria-label={closeLabel}
                  iconType="cross"
                  size="xs"
                  iconSize="s"
                  color="text"
                  onClick={closeAndFocusCell}
                />
              </EuiToolTip>
            </div>
            {actions.length > 0 && (
              <div css={styles.footer}>
                {actions.map(({ id, label, icon, 'data-test-subj': dataTestSubj, onExecute }) => (
                  <EuiButtonEmpty
                    key={id}
                    size="s"
                    iconType={icon}
                    onClick={onExecute}
                    data-test-subj={dataTestSubj}
                  >
                    {label}
                  </EuiButtonEmpty>
                ))}
              </div>
            )}
          </div>
        </EuiPopover>
      )}
    </div>
  );
};

const getDataGridCellDetailsStyles = (themeContext: UseEuiTheme) => {
  const { euiTheme } = themeContext;

  return {
    anchor: css({
      position: 'absolute',
      insetInline: 0,
      blockSize: 0,
      display: 'grid',
      pointerEvents: 'none',
    }),
    // Scrolls inside the panel rather than the panel itself, which would move the panel's border
    // with the content.
    body: css({
      overflowY: 'auto',
      color: euiTheme.colors.textParagraph,
      fontFamily: euiTheme.font.family,
      ...euiFontSize(themeContext, 's'),
      '&:focus': { outline: 'none' },
    }),
    content: css({
      position: 'relative',
      display: 'flex',
      alignItems: 'flex-start',
      gap: euiTheme.size.s,
      padding: euiTheme.size.s,
    }),
    children: css({
      flex: '1 1 auto',
      minInlineSize: 0,
      overflowWrap: 'anywhere',
      // Opted-in content reserves room for the adjacent close button in its first row.
      '&:has([data-details-layout="overlay"]) + *': {
        position: 'absolute',
        insetBlockStart: euiTheme.size.s,
        insetInlineEnd: euiTheme.size.s,
      },
    }),
    // Stays at the bottom of the panel while the content scrolls under it.
    footer: css({
      position: 'sticky',
      insetBlockEnd: 0,
      display: 'flex',
      flexWrap: 'wrap',
      gap: euiTheme.size.xs,
      padding: `${euiTheme.size.xs} ${euiTheme.size.s} ${euiTheme.size.s}`,
      borderBlockStart: euiTheme.border.thin,
      backgroundColor: euiTheme.colors.backgroundBasePlain,
    }),
  };
};
