/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';

export type TableGridColumnId = string;
export type TableGridRowId = string;

export interface TableGridCellAddress {
  rowId: TableGridRowId;
  columnId: TableGridColumnId;
}

export interface TableGridCellContext<TRow> extends TableGridCellAddress {
  row: TRow;
}

export type TableGridCellActionIcon = 'add' | 'copy' | 'filter' | 'remove' | 'subtract';

export interface TableGridCellAction {
  id: string;
  label: string;
  icon: TableGridCellActionIcon;
  dataTestSubj: string;
  onExecute: () => void;
}

export interface TableGridCellActionDefinition<TRow> {
  id: string;
  resolve: (context: TableGridCellContext<TRow>) => TableGridCellAction | undefined;
}

export interface TableGridColumnSizing {
  minWidth?: number;
  maxWidth?: number;
  /** Share of the table's width, relative to the other columns. */
  grow: number;
}

export interface TableGridColumn<TRow> {
  id: TableGridColumnId;
  label: string;
  sizing: TableGridColumnSizing;
  rowHeader?: boolean;
  visibleCellActions?: number;
  actions?: readonly TableGridCellActionDefinition<TRow>[];
  renderCell: (context: TableGridCellContext<TRow>) => ReactNode;
  getTextValue: (context: TableGridCellContext<TRow>) => string;
  renderDetails: (context: TableGridCellContext<TRow>) => ReactNode;
  getDetailsWarning?: (context: TableGridCellContext<TRow>) => string | undefined;
}

export interface TableGridControlCellContext<TRow> extends TableGridCellContext<TRow> {
  requestFocus: (address: TableGridCellAddress) => void;
}

export interface TableGridControlColumn<TRow> {
  id: TableGridColumnId;
  label: string;
  width: number;
  renderCell: (context: TableGridControlCellContext<TRow>) => ReactNode;
  onActivate?: (context: TableGridControlCellContext<TRow>) => string;
}

export interface TableGridAppearance {
  border: 'horizontal' | 'none';
  stripes: boolean;
  rowHover: 'highlight' | 'none';
  header: 'underline' | 'shade';
}

/** The row at the top of the table's view, and how far the table is scrolled past its top. */
export interface TableGridScrollAnchor {
  rowId: TableGridRowId;
  offset: number;
}

/** The legacy renderer restores a pixel position, the new one a row and the offset into it. */
export interface TableGridScrollState {
  initialTop: number;
  onChange: (scrollTop: number) => void;
  initialAnchor: TableGridScrollAnchor | undefined;
  onAnchorChange: (anchor: TableGridScrollAnchor) => void;
}

export interface TableGridModel<TRow> {
  id: string;
  ariaLabel: string;
  rows: readonly TRow[];
  getRowId: (row: TRow) => TableGridRowId;
  columns: readonly TableGridColumn<TRow>[];
  leadingControlColumns: readonly TableGridControlColumn<TRow>[];
  appearance: TableGridAppearance;
  headerVisibility?: boolean;
  rowHeight: 'auto';
  scroll: TableGridScrollState;
}
