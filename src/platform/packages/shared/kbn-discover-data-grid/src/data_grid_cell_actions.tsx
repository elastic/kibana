/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useLayoutEffect, useRef } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { css, keyframes } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiToolTip,
  euiCanAnimate,
  mathWithUnits,
  useEuiMemoizedStyles,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DataGridDetailsBoundary } from './data_grid_cell_details';
import type { DataGridCellAction } from './data_grid_column';

const INLINE_SHIFT_PROPERTY = '--kbnDataGridCellActionsInlineShift';

interface DataGridCellActionsProps {
  readonly actions: readonly DataGridCellAction[];
  readonly hasDetails: boolean;
  /** The cell shows its actions only because the pointer is over it: it has no focus or details. */
  readonly isHoverOnly: boolean;
  readonly isDetailsOpen: boolean;
  readonly cellRef: RefObject<HTMLDivElement>;
  /** The tab's container above the cell, which a click that focuses the cell scrolls into view. */
  readonly containerRef: RefObject<HTMLDivElement>;
  readonly onOpenDetails: () => void;
  readonly onCloseDetails: () => void;
  /** Returns focus to the cell after a click runs an action. */
  readonly onReturnFocusToCell: () => void;
  /** The grid's body, which the tab stays inside sideways. */
  readonly getBoundary: () => DataGridDetailsBoundary | undefined;
}

// How far the tab must move toward its cell's inline end to stay inside the grid's body sideways:
// back from the body's inline end, and above all from its inline start.
const getInlineShift = (
  cell: HTMLElement,
  tabSize: number,
  boundary: DataGridDetailsBoundary
): number => {
  const { left, right } = cell.getBoundingClientRect();
  // Positions along the inline axis, which grow toward the inline end.
  const [cellStart, boundaryStart, boundaryEnd] =
    getComputedStyle(cell).direction === 'rtl'
      ? [-right, -boundary.right, -boundary.left]
      : [left, boundary.left, boundary.right];
  return Math.max(boundaryStart, Math.min(cellStart, boundaryEnd - tabSize)) - cellStart;
};

/**
 * The tab of a cell's actions, joined to its outline above the cell at its inline start.
 */
export const DataGridCellActions = ({
  actions,
  hasDetails,
  isHoverOnly,
  isDetailsOpen,
  cellRef,
  containerRef,
  onOpenDetails,
  onCloseDetails,
  onReturnFocusToCell,
  getBoundary,
}: DataGridCellActionsProps): React.ReactElement => {
  const styles = useEuiMemoizedStyles(getDataGridCellActionsStyles);
  const tabRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const { current: container } = containerRef;
    const { current: tab } = tabRef;
    const { current: cell } = cellRef;
    const boundary = getBoundary();
    if (!container || !tab || !cell || !boundary) {
      return;
    }
    const shift = getInlineShift(cell, tab.offsetWidth, boundary);
    container.style.setProperty(INLINE_SHIFT_PROPERTY, `${shift}px`);
  }, [actions, cellRef, containerRef, getBoundary, hasDetails]);

  const runAction = useCallback(
    ({ detail }: MouseEvent<HTMLButtonElement>, onExecute: () => void) => {
      onExecute();
      if (detail !== 0 && containerRef.current?.contains(document.activeElement)) {
        onReturnFocusToCell();
      }
    },
    [containerRef, onReturnFocusToCell]
  );

  const expandLabel = i18n.translate('discoverDataGrid.cellActions.expandCellAriaLabel', {
    defaultMessage: 'Expand cell',
  });
  // In a column with details, keyboard users reach every action in them, opened with Enter, as in
  // EuiDataGrid, so the tab's buttons are not tab stops and F2 moves only into the cell's content.
  // Without details, the tab is the only place for the actions, so F2 reaches its buttons.
  const buttonTabIndex = hasDetails ? -1 : undefined;

  return (
    <div ref={containerRef} css={[styles.container, isHoverOnly && styles.hoverZone]}>
      <div
        ref={tabRef}
        role="group"
        aria-label={i18n.translate('discoverDataGrid.cellActions.toolbarAriaLabel', {
          defaultMessage: 'Cell actions',
        })}
        css={[styles.tab, isHoverOnly && styles.hoveredTab]}
      >
        {actions.map(({ id, label, icon, 'data-test-subj': dataTestSubj, onExecute }) => (
          <EuiToolTip
            key={id}
            content={label}
            display="flex"
            disableScreenReaderOutput
            repositionOnScroll
          >
            <EuiButtonIcon
              aria-label={label}
              data-test-subj={dataTestSubj}
              iconType={icon}
              size="xs"
              iconSize="s"
              color="text"
              tabIndex={buttonTabIndex}
              css={styles.button}
              onClick={(event: MouseEvent<HTMLButtonElement>) => runAction(event, onExecute)}
            />
          </EuiToolTip>
        ))}
        {hasDetails && (
          <EuiToolTip
            content={expandLabel}
            display="flex"
            disableScreenReaderOutput
            repositionOnScroll
          >
            <EuiButtonIcon
              aria-label={expandLabel}
              aria-haspopup="dialog"
              aria-expanded={isDetailsOpen}
              iconType="maximize"
              size="xs"
              iconSize="s"
              color="text"
              tabIndex={buttonTabIndex}
              css={styles.button}
              onClick={isDetailsOpen ? onCloseDetails : onOpenDetails}
            />
          </EuiToolTip>
        )}
      </div>
    </div>
  );
};

const slideIn = keyframes({
  from: { transform: 'scaleY(0)' },
  to: { transform: 'scaleY(1)' },
});

const getDataGridCellActionsStyles = (themeContext: UseEuiTheme) => {
  const { euiTheme } = themeContext;
  const borderWidth = euiTheme.border.width.thin;
  const focusColor = euiTheme.components.dataGridRowBorderActive;
  const hoverColor = euiTheme.components.dataGridRowBorderHover;
  const shift = `var(${INLINE_SHIFT_PROPERTY}, 0px)`;

  return {
    // Above the cell at its inline start, and above the cell's hover and focus outlines. It may
    // overflow into the neighbouring cell.
    container: css({
      position: 'absolute',
      insetBlockEnd: '100%',
      insetInlineStart: shift,
      zIndex: 4,
    }),
    // While the cell is only hovered, a strip above it stays part of the cell, so that the pointer
    // can move up to the tab without hovering the row above.
    hoverZone: css({
      minInlineSize: '50%',
      paddingInlineEnd: euiTheme.size.base,
    }),
    tab: css({
      position: 'relative',
      display: 'flex',
      gap: euiTheme.size.xxs,
      inlineSize: 'fit-content',
      marginBlockEnd: `-${borderWidth}`,
      paddingInline: euiTheme.size.xxs,
      border: `${borderWidth} solid ${focusColor}`,
      borderRadius: mathWithUnits(euiTheme.border.radius.inline, (size) => size / 2),
      borderEndStartRadius: 0,
      backgroundColor: focusColor,
      '&::after': {
        content: '""',
        position: 'absolute',
        insetBlockStart: '100%',
        insetInlineStart: `-${borderWidth}`,
        inlineSize: mathWithUnits(borderWidth, (size) => size * 2),
        blockSize: mathWithUnits(borderWidth, (size) => size * 2),
        backgroundColor: 'inherit',
      },
      transformOrigin: 'bottom',
      [euiCanAnimate]: {
        transform: 'scaleY(0)',
        animation: `${slideIn} ${euiTheme.animation.fast} forwards`,
      },
    }),
    hoveredTab: css({
      borderColor: hoverColor,
      backgroundColor: hoverColor,
      [euiCanAnimate]: {
        animationDelay: euiTheme.animation.slow,
      },
    }),
    button: css({
      inlineSize: euiTheme.size.base,
      blockSize: mathWithUnits([euiTheme.size.base, euiTheme.size.xs], (base, xs) => base + xs),
      borderRadius: 0,
      color: euiTheme.colors.emptyShade,
      // EUI's focus ring would take the tab's own color, so the ring is drawn in the icons' color.
      // It is solid, unlike EUI's `auto` style, which Safari draws in the system's color.
      '&:focus:focus-visible': {
        outline: `${euiTheme.focus.width} solid ${euiTheme.colors.emptyShade}`,
        outlineOffset: mathWithUnits(euiTheme.focus.width, (width) => -width / 2),
      },
    }),
  };
};
