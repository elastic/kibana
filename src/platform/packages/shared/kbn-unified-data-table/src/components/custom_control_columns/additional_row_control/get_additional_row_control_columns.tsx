/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { RowControlColumn, RowControlRowProps } from '@kbn/discover-utils';
import type { EuiDataGridCellValueElementProps } from '@elastic/eui';
import { DEFAULT_CONTROL_COLUMN_WIDTH } from '../../../constants';
import { CompatibleSlotCell, createAvailableControlsGetter } from './row_control_column';
import { RowMenuControlCell } from './row_menu_control_column';

export const DEFAULT_VISIBLE_ROW_LEADING_CONTROLS = 2;

export interface AdditionalRowControls {
  getAvailableControls: (rowProps: RowControlRowProps) => RowControlColumn[];
  numInlineSlots: number;
  hasMenu: boolean;
}

export const getAdditionalRowControls = (
  rowControlColumns: RowControlColumn[],
  visibleRowLeadingControls: number = DEFAULT_VISIBLE_ROW_LEADING_CONTROLS
): {
  totalWidth: number;
  controls?: AdditionalRowControls;
} => {
  // Minimum 2: at least one inline control plus the overflow menu slot.
  const totalVisible = Math.max(2, visibleRowLeadingControls);
  const n = rowControlColumns.length;

  if (n === 0) return { totalWidth: 0 };

  // Shared cache: isAvailable is evaluated at most once per record across inline and menu.
  const getAvailableControls = createAvailableControlsGetter(rowControlColumns);

  // Each inline slot picks the Kth available action per-row (after isAvailable filtering),
  // so the visible count reflects truly compatible actions rather than positional gaps.
  const allInline = n <= totalVisible;
  const numInlineSlots = allInline ? n : totalVisible - 1;

  // Width is computed from the static action list as a best-effort estimate;
  // per-row filtering may leave some slots empty but the column width stays fixed.
  const inlineWidth = rowControlColumns
    .slice(0, numInlineSlots)
    .reduce((acc, col) => acc + (col.width ?? DEFAULT_CONTROL_COLUMN_WIDTH), 0);

  return {
    controls: { getAvailableControls, numInlineSlots, hasMenu: !allInline },
    totalWidth: allInline ? inlineWidth : inlineWidth + DEFAULT_CONTROL_COLUMN_WIDTH,
  };
};

/**
 * Renders the inline row controls followed by the overflow menu, which only shows the actions
 * that didn't fit in the inline slots and are available for the current row.
 */
export const AdditionalRowControlCells = ({
  controls: { getAvailableControls, numInlineSlots, hasMenu },
  ...props
}: EuiDataGridCellValueElementProps & { controls: AdditionalRowControls }) => (
  <>
    {Array.from({ length: numInlineSlots }, (_, slotIndex) => (
      <CompatibleSlotCell
        key={slotIndex}
        {...props}
        slotIndex={slotIndex}
        getAvailableControls={getAvailableControls}
      />
    ))}
    {hasMenu && (
      <RowMenuControlCell
        {...props}
        getAvailableControls={getAvailableControls}
        startIndex={numInlineSlots}
      />
    )}
  </>
);
