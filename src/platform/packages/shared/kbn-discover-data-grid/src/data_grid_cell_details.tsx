/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useLayoutEffect, useState } from 'react';
import type { KeyboardEvent, MutableRefObject, ReactNode, RefObject } from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiFocusTrap,
  EuiPortal,
  euiFontSize,
  euiShadowMedium,
  keys,
  useEuiMemoizedStyles,
  useEuiTheme,
  useResizeObserver,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DataGridCellAction } from './data_grid_column';

/** The part of the viewport, in viewport coordinates, that the details stay inside. */
export type DataGridDetailsBoundary = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>;

interface DataGridCellDetailsProps {
  readonly cellRef: RefObject<HTMLDivElement>;
  /** The cell's actions toolbar, which the details open below. */
  readonly anchorRef: RefObject<HTMLDivElement>;
  readonly panelRef: MutableRefObject<HTMLDivElement | null>;
  readonly actions: readonly DataGridCellAction[];
  readonly getBoundary: () => DataGridDetailsBoundary | undefined;
  readonly onClose: (restoreFocus: boolean) => void;
  readonly children: ReactNode;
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
const ANCHOR_GAP = 4;
const MIN_INLINE_SIZE = 400;
const MAX_BLOCK_SIZE = 400;

// Opens below the anchor, or above it when there is no room below, aligned to the cell's inline end
// and kept inside the boundary. It is as wide as its cell, and wide enough to read in a narrow one,
// so next to the boundary's inline start it extends past the cell's inline end instead.
const placePanel = (
  panel: HTMLElement,
  cell: HTMLElement,
  anchor: HTMLElement,
  boundary: DataGridDetailsBoundary
): void => {
  const cellRect = cell.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const isRtl = getComputedStyle(cell).direction === 'rtl';
  const viewportWidth = document.documentElement.clientWidth;

  const panelWidth = Math.min(
    Math.max(cellRect.width - 2 * EDGE_INSET, MIN_INLINE_SIZE),
    Math.max(boundary.right - boundary.left - 2 * EDGE_INSET, 0)
  );
  const availableBlockSize = Math.max(boundary.bottom - boundary.top - 2 * EDGE_INSET, 0);
  Object.assign(panel.style, {
    inlineSize: `${panelWidth}px`,
    maxBlockSize: `${Math.min(MAX_BLOCK_SIZE, availableBlockSize)}px`,
  });
  const { offsetHeight: panelHeight } = panel;

  const below = anchorRect.bottom + ANCHOR_GAP;
  const above = anchorRect.top - ANCHOR_GAP - panelHeight;
  const fitsBelow = below + panelHeight <= boundary.bottom - EDGE_INSET;
  const preferredTop = fitsBelow || above < boundary.top + EDGE_INSET ? below : above;
  const top = Math.max(
    boundary.top + EDGE_INSET,
    Math.min(preferredTop, boundary.bottom - EDGE_INSET - panelHeight)
  );

  if (isRtl) {
    const inlineEnd = Math.max(cellRect.left, boundary.left) + EDGE_INSET;
    const left = Math.min(inlineEnd, boundary.right - EDGE_INSET - panelWidth);
    Object.assign(panel.style, { top: `${top}px`, left: `${left}px` });
  } else {
    const inlineEnd = Math.min(cellRect.right, boundary.right) - EDGE_INSET;
    const right = Math.max(inlineEnd, boundary.left + EDGE_INSET + panelWidth);
    Object.assign(panel.style, { top: `${top}px`, right: `${viewportWidth - right}px` });
  }
};

// The z-index of the cell's outermost positioned ancestor that sets one, such as a flyout or a modal:
// the stacking context that the details, portalled to the body, must rise above. EuiPopover measures
// its anchor the same way.
const getHostZIndex = (cell: HTMLElement): number => {
  const ancestors: HTMLElement[] = [];
  for (let ancestor = cell.offsetParent; ancestor instanceof HTMLElement;) {
    ancestors.unshift(ancestor);
    ancestor = ancestor.offsetParent;
  }
  const zIndex = ancestors
    .map((ancestor) => parseInt(getComputedStyle(ancestor).zIndex, 10))
    .find((value) => !Number.isNaN(value));
  return zIndex ?? 0;
};

/**
 * A cell's details: a modal dialog with the consumer's content and every action of the cell with its
 * label. Like EuiDataGrid's cell popover, it has no Close button: Escape or a pointer down outside
 * closes it. It follows its cell while the grid scrolls, and contains focus and keys.
 */
export const DataGridCellDetails = ({
  cellRef,
  anchorRef,
  panelRef,
  actions,
  getBoundary,
  onClose,
  children,
}: DataGridCellDetailsProps): React.ReactElement => {
  const styles = useEuiMemoizedStyles(getDataGridCellDetailsStyles);
  const { euiTheme } = useEuiTheme();
  // EuiPortal mounts its children after its own mount, so the panel is tracked with a callback ref.
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const setPanelRef = useCallback(
    (element: HTMLDivElement | null) => {
      panelRef.current = element;
      setPanel(element);
    },
    [panelRef]
  );
  const { height: panelHeight } = useResizeObserver(panel, 'height');

  // Above the cell's host, such as a flyout or a modal, and the grid's sticky header, by the level of
  // EUI's popovers.
  useLayoutEffect(() => {
    const { current: cell } = cellRef;
    if (panel && cell) {
      panel.style.zIndex = String(getHostZIndex(cell) + Number(euiTheme.levels.menu));
    }
  }, [cellRef, euiTheme.levels.menu, panel]);

  useLayoutEffect(() => {
    if (!panel) {
      return;
    }
    let frame: number | undefined;
    const place = () => {
      frame = undefined;
      const cell = cellRef.current;
      const boundary = getBoundary();
      if (cell && boundary) {
        placePanel(panel, cell, anchorRef.current ?? cell, boundary);
      }
    };
    const schedulePlacement = () => {
      if (frame === undefined) {
        frame = requestAnimationFrame(place);
      }
    };

    place();
    window.addEventListener('scroll', schedulePlacement, true);
    window.addEventListener('resize', schedulePlacement);
    return () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
      window.removeEventListener('scroll', schedulePlacement, true);
      window.removeEventListener('resize', schedulePlacement);
    };
  }, [anchorRef, cellRef, getBoundary, panel, panelHeight]);

  // Keys never leave the details: Escape closes them, and navigation keys keep their default
  // behavior, such as scrolling the details, without moving the grid or reaching its host.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === keys.ESCAPE) {
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
        return;
      }
      if (NAVIGATION_KEYS.has(event.key)) {
        event.stopPropagation();
      }
    },
    [onClose]
  );
  // The cell's own controls, such as its Expand button, handle their clicks themselves.
  const onClickOutside = useCallback(
    ({ target }: Event) => {
      if (target instanceof Node && cellRef.current?.contains(target)) {
        return;
      }
      onClose(false);
    },
    [cellRef, onClose]
  );
  const initialFocus = useCallback(() => panelRef.current ?? document.body, [panelRef]);

  return (
    <EuiPortal>
      {/* The details are portalled, so they need a focus lock of their own: a host's lock, such
          as a flyout's, would pull focus back out of them. */}
      <EuiFocusTrap returnFocus={false} initialFocus={initialFocus} onClickOutside={onClickOutside}>
        {/* Wraps the dialog, so that keys pressed while the dialog itself has focus are caught. */}
        <div role="presentation" onKeyDown={onKeyDown}>
          <div
            ref={setPanelRef}
            role="dialog"
            aria-modal={true}
            aria-label={i18n.translate('discoverDataGrid.cellDetails.dialogAriaLabel', {
              defaultMessage: 'Cell details',
            })}
            tabIndex={-1}
            css={styles.panel}
          >
            <div css={styles.content}>{children}</div>
            {actions.length > 0 && (
              <div css={styles.footer}>
                {actions.map(({ id, label, icon, onExecute }) => (
                  <EuiButtonEmpty key={id} size="s" iconType={icon} onClick={onExecute}>
                    {label}
                  </EuiButtonEmpty>
                ))}
              </div>
            )}
          </div>
        </div>
      </EuiFocusTrap>
    </EuiPortal>
  );
};

const getDataGridCellDetailsStyles = (themeContext: UseEuiTheme) => {
  const { euiTheme } = themeContext;

  return {
    panel: css(
      {
        position: 'fixed',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        padding: euiTheme.size.s,
        border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`,
        borderRadius: euiTheme.border.radius.panel,
        backgroundColor: euiTheme.colors.backgroundBasePlain,
        color: euiTheme.colors.textParagraph,
        fontFamily: euiTheme.font.family,
        ...euiFontSize(themeContext, 's'),
        outline: 'none',
        '&:focus-visible': {
          outline: `${euiTheme.focus.width} solid ${euiTheme.colors.primary}`,
        },
      },
      euiShadowMedium(themeContext)
    ),
    content: css({
      minBlockSize: 0,
      overflowY: 'auto',
      overflowWrap: 'anywhere',
    }),
    footer: css({
      display: 'flex',
      flexWrap: 'wrap',
      flexShrink: 0,
      gap: euiTheme.size.xs,
      marginBlockStart: euiTheme.size.s,
      paddingBlockStart: euiTheme.size.xs,
      borderBlockStart: euiTheme.border.thin,
    }),
  };
};
