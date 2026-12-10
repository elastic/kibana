/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, MouseEvent, RefObject } from 'react';
import { css, keyframes } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiIcon,
  EuiToolTip,
  mathWithUnits,
  useEuiMemoizedStyles,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import { CELL_PADDING_PROPERTY } from './data_grid.styles';
import type { DataGridDetailsBoundary } from './data_grid_cell_details';
import type { DataGridCellAction } from './data_grid_column';

const HOVER_EXPAND_DELAY_MS = 200;
const POP_IN_STAGGER_MS = 40;
const COLLAPSED_SCALE_PROPERTY = '--kbnDataGridCellActionsCollapsedScale';
const GROW_ORIGIN_PROPERTY = '--kbnDataGridCellActionsGrowOrigin';
const INWARD_SHIFT_PROPERTY = '--kbnDataGridCellActionsInwardShift';

interface DataGridCellActionsProps {
  readonly actions: readonly DataGridCellAction[];
  readonly hasDetails: boolean;
  /** Focus is inside the cell, which keeps the toolbar expanded among the cell's tab stops. */
  readonly isInteracting: boolean;
  readonly isDetailsOpen: boolean;
  readonly cellRef: RefObject<HTMLDivElement>;
  readonly containerRef: RefObject<HTMLDivElement>;
  readonly onOpenDetails: () => void;
  readonly onCloseDetails: () => void;
  /** Returns focus to the cell when the focused action disappears, or after a click runs one. */
  readonly onReturnFocusToCell: () => void;
  /** The part of the viewport that the grid shows, which the expanded toolbar stays inside. */
  readonly getBoundary: () => DataGridDetailsBoundary | undefined;
}

// How far the expanded toolbar must move toward its cell's inline end to stay inside the grid, as
// far from the grid's edge as from the cell's.
const getInwardShift = (
  container: HTMLElement,
  cell: HTMLElement,
  boundary: DataGridDetailsBoundary | undefined
): number => {
  if (!boundary) {
    return 0;
  }
  const toolbarRect = container.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const overflow =
    getComputedStyle(cell).direction === 'rtl'
      ? toolbarRect.right - (boundary.right - (toolbarRect.left - cellRect.left))
      : boundary.left + (cellRect.right - toolbarRect.right) - toolbarRect.left;
  return Math.max(0, Math.ceil(overflow));
};

/**
 * A pointer-only trigger at the cell's inline end that expands into a toolbar of the cell's actions.
 */
export const DataGridCellActions = ({
  actions,
  hasDetails,
  isInteracting,
  isDetailsOpen,
  cellRef,
  containerRef,
  onOpenDetails,
  onCloseDetails,
  onReturnFocusToCell,
  getBoundary,
}: DataGridCellActionsProps): React.ReactElement => {
  const styles = useEuiMemoizedStyles(getDataGridCellActionsStyles);
  const [isPointerExpanded, setIsPointerExpanded] = useState(false);
  const hoverTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimerRef.current), []);

  const onMouseEnter = useCallback(() => {
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(
      () => setIsPointerExpanded(true),
      HOVER_EXPAND_DELAY_MS
    );
  }, []);
  const onMouseLeave = useCallback(() => {
    window.clearTimeout(hoverTimerRef.current);
    setIsPointerExpanded(false);
  }, []);
  const onTriggerClick = useCallback(() => {
    window.clearTimeout(hoverTimerRef.current);
    if (hasDetails) {
      onOpenDetails();
    } else {
      setIsPointerExpanded(true);
    }
  }, [hasDetails, onOpenDetails]);

  // Removing the focused action's button leaves focus on the document body, outside the grid.
  const focusedButtonRef = useRef<EventTarget | null>(null);
  const onFocus = useCallback(({ target }: FocusEvent<HTMLDivElement>) => {
    focusedButtonRef.current = target;
  }, []);
  const onBlur = useCallback(({ relatedTarget }: FocusEvent<HTMLDivElement>) => {
    if (relatedTarget) {
      focusedButtonRef.current = null;
    }
  }, []);
  useLayoutEffect(() => {
    const focusedButton = focusedButtonRef.current;
    if (
      focusedButton instanceof Node &&
      !focusedButton.isConnected &&
      document.activeElement === document.body
    ) {
      focusedButtonRef.current = null;
      onReturnFocusToCell();
    }
  }, [actions, onReturnFocusToCell]);

  const runAction = useCallback(
    ({ detail }: MouseEvent<HTMLButtonElement>, onExecute: () => void) => {
      onExecute();
      if (detail === 0) {
        return;
      }
      window.clearTimeout(hoverTimerRef.current);
      setIsPointerExpanded(false);
      if (containerRef.current?.contains(document.activeElement)) {
        onReturnFocusToCell();
      }
    },
    [containerRef, onReturnFocusToCell]
  );

  const isExpanded = isPointerExpanded || isInteracting || isDetailsOpen;

  const collapsedWidthRef = useRef(0);
  useLayoutEffect(() => {
    const { current: container } = containerRef;
    const { current: cell } = cellRef;
    if (!container || !cell) {
      return;
    }
    container.style.removeProperty(INWARD_SHIFT_PROPERTY);
    if (!isExpanded) {
      collapsedWidthRef.current = container.offsetWidth;
      return;
    }
    const { current: collapsedWidth } = collapsedWidthRef;
    const { offsetWidth: expandedWidth } = container;
    const shift = getInwardShift(container, cell, getBoundary());
    const growOrigin = (expandedWidth * shift) / (expandedWidth - collapsedWidth);
    container.style.setProperty(INWARD_SHIFT_PROPERTY, `${shift}px`);
    container.style.setProperty(COLLAPSED_SCALE_PROPERTY, String(collapsedWidth / expandedWidth));
    container.style.setProperty(GROW_ORIGIN_PROPERTY, `${growOrigin}px`);
  }, [actions, cellRef, containerRef, getBoundary, hasDetails, isExpanded]);

  const expandLabel = i18n.translate('discoverDataGrid.cellActions.expandCellAriaLabel', {
    defaultMessage: 'Expand cell',
  });

  return (
    <div
      ref={containerRef}
      css={styles.container}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {isExpanded ? (
        <div
          role="group"
          aria-label={i18n.translate('discoverDataGrid.cellActions.toolbarAriaLabel', {
            defaultMessage: 'Cell actions',
          })}
          css={styles.toolbar}
        >
          {actions.map(({ id, label, icon, onExecute }, index) => (
            <span
              key={id}
              css={styles.toolbarItem}
              style={{ animationDelay: `${index * POP_IN_STAGGER_MS}ms` }}
            >
              <EuiToolTip
                content={label}
                display="flex"
                disableScreenReaderOutput
                repositionOnScroll
              >
                <EuiButtonIcon
                  aria-label={label}
                  iconType={icon}
                  size="xs"
                  iconSize="s"
                  color="text"
                  css={styles.button}
                  onClick={(event: MouseEvent<HTMLButtonElement>) => runAction(event, onExecute)}
                />
              </EuiToolTip>
            </span>
          ))}
          {hasDetails && (
            <span
              css={styles.toolbarItem}
              style={{ animationDelay: `${actions.length * POP_IN_STAGGER_MS}ms` }}
            >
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
                  css={styles.button}
                  onClick={isDetailsOpen ? onCloseDetails : onOpenDetails}
                />
              </EuiToolTip>
            </span>
          )}
        </div>
      ) : (
        <span aria-hidden={true} css={styles.trigger} onClick={onTriggerClick}>
          <EuiIcon type="ellipsis" size="s" aria-hidden={true} />
        </span>
      )}
    </div>
  );
};

const popIn = keyframes({
  from: { opacity: 0, transform: 'scale(0.4)' },
  to: { opacity: 1, transform: 'scale(1)' },
});

const getDataGridCellActionsStyles = ({ euiTheme }: UseEuiTheme) => {
  const border = `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain}`;
  const triggerSize = mathWithUnits([euiTheme.size.l, euiTheme.size.xs], (l, xs) => l - xs);
  const buttonSize = mathWithUnits(
    [triggerSize, euiTheme.border.width.thin],
    (size, borderWidth) => size - 2 * borderWidth
  );
  const cellPadding = `var(${CELL_PADDING_PROPERTY})`;
  // Passes its full width early, then settles.
  const grow = keyframes({
    from: {
      transform: `scaleX(var(${COLLAPSED_SCALE_PROPERTY}))`,
      borderRadius: euiTheme.border.radius.inline,
      animationTimingFunction: 'linear',
    },
    '20%': {
      transform: 'scaleX(1.06)',
      borderRadius: euiTheme.border.radius.panel,
      animationTimingFunction: 'ease-out',
    },
  });

  return {
    // Above the cell's hover and focus outlines. It may overflow into the neighbouring cell.
    container: css({
      position: 'absolute',
      insetBlockStart: `min((100% - ${triggerSize}) / 2, ${cellPadding})`,
      insetInlineEnd: `calc(${cellPadding} - var(${INWARD_SHIFT_PROPERTY}, 0px))`,
      zIndex: 4,
      display: 'flex',
      alignItems: 'center',
      blockSize: triggerSize,
      whiteSpace: 'nowrap',
    }),
    trigger: css({
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      inlineSize: triggerSize,
      blockSize: triggerSize,
      boxSizing: 'border-box',
      border,
      borderRadius: euiTheme.border.radius.inline,
      backgroundColor: euiTheme.colors.backgroundBasePlain,
      color: euiTheme.colors.textParagraph,
      cursor: 'pointer',
    }),
    toolbar: css({
      display: 'flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      blockSize: triggerSize,
      gap: euiTheme.size.xxs,
      paddingInline: euiTheme.size.xxs,
      border,
      borderRadius: euiTheme.border.radius.panel,
      backgroundColor: euiTheme.colors.backgroundBasePlain,
      // From the trigger, at the inline end unless the toolbar moved inward.
      transformOrigin: `calc(100% - var(${GROW_ORIGIN_PROPERTY}, 0px))`,
      '&:dir(rtl)': {
        transformOrigin: `var(${GROW_ORIGIN_PROPERTY}, 0px)`,
      },
      animation: `${grow} ${euiTheme.animation.slow}`,
      '@media (prefers-reduced-motion: reduce)': {
        animation: 'none',
      },
    }),
    button: css({
      inlineSize: buttonSize,
      blockSize: buttonSize,
    }),
    toolbarItem: css({
      display: 'inline-flex',
      animation: `${popIn} ${euiTheme.animation.normal} ${euiTheme.animation.bounce} both`,
      '@media (prefers-reduced-motion: reduce)': {
        animation: 'none',
      },
    }),
  };
};
