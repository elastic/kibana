/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import type { IconType } from '@elastic/eui';

import type { ResolvedDataGridColumnSizing } from './data_grid_column_sizing';
import { resolveDataGridColumnSizing } from './data_grid_column_sizing';

export interface DataGridCellContext<TRow extends object, TValue> {
  row: TRow;
  rowId: string;
  columnId: string;
  displayIndex: number;
  value: TValue;
}

/** How a column's width is computed. All widths are CSS pixels, and all numbers finite and non-negative. */
export interface DataGridColumnSizing {
  /** Lower bound for the computed width. Defaults to 100, or to `defaultWidth` or `maxWidth` when smaller. */
  readonly minWidth?: number;
  /** Upper bound for the computed width. Defaults to no bound. */
  readonly maxWidth?: number;
  /** Width before the remaining space is shared. Defaults to 0. */
  readonly defaultWidth?: number;
  /** Share of the remaining space, relative to the other columns. 0 keeps `defaultWidth`. Defaults to 1. */
  readonly grow?: number;
  /** Whether a pointer can resize the column from its header. Defaults to true. */
  readonly resizable?: boolean;
}

/** An operation on one cell. */
export interface DataGridCellAction {
  /** Unique among the cell's actions. Keeps focus on the action when its label or icon changes. */
  readonly id: string;
  /** Plain text: the button's accessible name and tooltip, and its text in the cell details. */
  readonly label: string;
  /** Drawn by the grid, at its own size and colour, in its action buttons. */
  readonly icon: IconType;
  readonly onExecute: () => void;
}

export interface DataGridColumnOptions<TRow extends object, TValue> {
  id: string;
  header: ReactNode;
  ariaLabel?: string;
  sizing?: DataGridColumnSizing;
  getValue: (row: TRow) => TValue;
  getTextValue: (context: DataGridCellContext<TRow, TValue>) => string;
  renderCell: (context: DataGridCellContext<TRow, TValue>) => ReactNode;
  /** The actions available for a cell, in display order. Called only for cells that show their actions. */
  getActions?: (context: DataGridCellContext<TRow, TValue>) => readonly DataGridCellAction[];
  /** The content of a cell's details. A column without it has no Expand action. */
  renderDetails?: (context: DataGridCellContext<TRow, TValue>) => ReactNode;
}

interface InternalDataGridCellContext<TRow extends object> {
  row: TRow;
  rowId: string;
  columnId: string;
  displayIndex: number;
}

interface InternalDataGridColumn<TRow extends object> {
  sizing: ResolvedDataGridColumnSizing;
  getValue: (row: TRow) => unknown;
  getTextValue: (context: InternalDataGridCellContext<TRow>, value: unknown) => string;
  renderCell: (context: InternalDataGridCellContext<TRow>, value: unknown) => ReactNode;
  getActions?: (
    context: InternalDataGridCellContext<TRow>,
    value: unknown
  ) => readonly DataGridCellAction[];
  renderDetails?: (context: InternalDataGridCellContext<TRow>, value: unknown) => ReactNode;
}

const internalColumnDefinition: unique symbol = Symbol('internalColumnDefinition');

export interface DataGridColumn<TRow extends object> {
  readonly id: string;
  readonly header: ReactNode;
  readonly ariaLabel?: string;
  readonly [internalColumnDefinition]: InternalDataGridColumn<TRow>;
}

export interface DataGridColumnHelper<TRow extends object> {
  accessor: <TValue>(options: DataGridColumnOptions<TRow, TValue>) => DataGridColumn<TRow>;
}

const createDataGridColumn = <TRow extends object, TValue>({
  id,
  header,
  ariaLabel,
  sizing,
  getValue,
  getTextValue,
  renderCell,
  getActions,
  renderDetails,
}: DataGridColumnOptions<TRow, TValue>): DataGridColumn<TRow> => {
  const withValue = (
    context: InternalDataGridCellContext<TRow>,
    value: unknown
  ): DataGridCellContext<TRow, TValue> => ({
    ...context,
    // These callbacks and the accessor are paired by this factory before TValue is erased.
    value: value as TValue,
  });

  return {
    id,
    header,
    ariaLabel,
    [internalColumnDefinition]: {
      sizing: resolveDataGridColumnSizing(id, sizing),
      getValue,
      getTextValue: (context, value) => getTextValue(withValue(context, value)),
      renderCell: (context, value) => renderCell(withValue(context, value)),
      getActions: getActions && ((context, value) => getActions(withValue(context, value))),
      renderDetails:
        renderDetails && ((context, value) => renderDetails(withValue(context, value))),
    },
  };
};

export const createDataGridColumnHelper = <TRow extends object>(): DataGridColumnHelper<TRow> => ({
  accessor: createDataGridColumn,
});

export const getDataGridColumnSizing = <TRow extends object>(
  column: DataGridColumn<TRow>
): ResolvedDataGridColumnSizing => column[internalColumnDefinition].sizing;

export const getDataGridColumnValue = <TRow extends object>(
  column: DataGridColumn<TRow>,
  row: TRow
): unknown => column[internalColumnDefinition].getValue(row);

export const getDataGridCellTextValue = <TRow extends object>(
  column: DataGridColumn<TRow>,
  context: InternalDataGridCellContext<TRow>,
  value: unknown
): string => column[internalColumnDefinition].getTextValue(context, value);

export const renderDataGridCell = <TRow extends object>(
  column: DataGridColumn<TRow>,
  context: InternalDataGridCellContext<TRow>,
  value: unknown
): ReactNode => column[internalColumnDefinition].renderCell(context, value);

export const NO_CELL_ACTIONS: readonly DataGridCellAction[] = [];

export const getDataGridCellActions = <TRow extends object>(
  column: DataGridColumn<TRow>,
  context: InternalDataGridCellContext<TRow>,
  value: unknown
): readonly DataGridCellAction[] =>
  column[internalColumnDefinition].getActions?.(context, value) ?? NO_CELL_ACTIONS;

export const hasDataGridCellDetails = <TRow extends object>(
  column: DataGridColumn<TRow>
): boolean => column[internalColumnDefinition].renderDetails !== undefined;

/** Whether the column's cells may show actions, an Expand action, or both. */
export const mayShowDataGridCellActions = <TRow extends object>(
  column: DataGridColumn<TRow>
): boolean =>
  column[internalColumnDefinition].getActions !== undefined || hasDataGridCellDetails(column);

export const renderDataGridCellDetails = <TRow extends object>(
  column: DataGridColumn<TRow>,
  context: InternalDataGridCellContext<TRow>,
  value: unknown
): ReactNode => column[internalColumnDefinition].renderDetails?.(context, value);
