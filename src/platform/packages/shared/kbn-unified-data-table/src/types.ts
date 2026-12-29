/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FunctionComponent } from 'react';
import type {
  EuiContextMenuItem,
  EuiDataGridCellValueElementProps,
  EuiDataGridColumn,
} from '@elastic/eui';
import type { DataTableRecord } from '@kbn/discover-utils/src/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataSource } from '@kbn/data-source';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { SerializableRecord } from '@kbn/utility-types';
import type { AggregateQuery, Filter, Query, TimeRange } from '@kbn/es-query';
export type { DataGridDensity } from './constants';

/**
 * User configurable state of data grid, persisted in saved search
 */
export interface UnifiedDataTableSettings {
  columns?: Record<string, UnifiedDataTableSettingsColumn>;
}

export interface UnifiedDataTableSettingsColumn {
  width?: number;
  /**
  Optional props passed to Columns to display provided labels as column names instead of field names.
  This object maps column field names to their corresponding display labels.
  These labels will take precedence over the data view field names.
  */
  display?: string;
}

export type ValueToStringConverter = (
  rowIndex: number,
  columnId: string,
  options?: { compatibleWithCSV?: boolean }
) => { formattedString: string; withFormula: boolean };

export type DataGridCellValueElementProps = EuiDataGridCellValueElementProps & {
  row: DataTableRecord;
  dataView: DataView;
  fieldFormats: FieldFormatsStart;
  closePopover: () => void;
  /** Whether the grid provides its own close button for the cell details. */
  hasPopoverCloseButton?: boolean;
  isCompressed?: boolean;
  dataSource?: DataSource;
};

export type CustomCellRenderer = Record<string, FunctionComponent<DataGridCellValueElementProps>>;

export interface CopyValueConverterProps {
  row: DataTableRecord;
  columnId: string;
  dataView: DataView;
  fieldFormats: FieldFormatsStart;
  dataSource?: DataSource;
}

export type CopyValueConverter = (
  props: CopyValueConverterProps
) => string | readonly string[] | null | undefined;

export type CopyValueConverters = Record<string, CopyValueConverter>;

export interface CustomGridColumnProps {
  column: EuiDataGridColumn;
  headerRowHeight?: number;
}

export type CustomGridColumnsConfiguration = Record<
  string,
  (props: CustomGridColumnProps) => EuiDataGridColumn
>;

export type DataGridPaginationMode = 'multiPage' | 'singlePage' | 'infinite';

/**
 * Render mode of the grid: 'interactive' (default), 'non-interactive', which renders it without
 * interactive controls (sorting, column actions/resizing, drag-and-drop, etc.) but keeps pagination
 * and the full screen selector, or 'print', which additionally removes those and the footer.
 */
export type DataGridRenderMode = 'interactive' | 'non-interactive' | 'print';

export type DocumentsDisplayMode = 'table' | 'json';

/**
 * Settings that only apply while the source column is rendered in JSON mode.
 */
export interface JsonModeSettings extends SerializableRecord {
  hideNulls?: boolean;
  wrapLines?: boolean;
  /** How many nodes each JSON cell renders by default (≈ one line each); seeds the initial expansion. */
  defaultRenderedNodes?: number;
}

export type CustomBulkActions = Array<
  Omit<React.ComponentProps<typeof EuiContextMenuItem>, 'onClick'> & {
    onClick: (payload: { selectedDocIds: string[] }) => void;
    /**
     * Optional predicate to decide whether the action should be shown for the
     * current selection. Returning `false` hides the action from the menu.
     * If omitted, the action is always shown.
     */
    isAvailable?: (payload: { selectedDocIds: string[] }) => boolean;
    /**
     * Optional reason the action cannot run on the current selection. Renders the action
     * disabled, with the reason as its tooltip.
     */
    getDisabledReason?: (payload: { selectedDocIds: string[] }) => string | undefined;
    label: React.ReactElement | string;
    key: string;
  }
>;

export type DocMap = Map<string, { doc: DataTableRecord; docIndex: number }>;

/**
 * The query and filters the rows were fetched with.
 */
export interface UnifiedDataTableQueryContext {
  query?: Query | AggregateQuery;
  filters?: Filter[];
  /** An additional KQL/Lucene query applied on top of `query`, e.g. a dashboard's query */
  filterQuery?: Query;
  /** The time range of the rows, when it differs from the global time range */
  timeRange?: TimeRange;
}

/**
 * Opens a query, with optional filters, in a new Discover tab.
 */
export type UnifiedDataTableOpenInNewTab = (params: {
  query?: Query | AggregateQuery;
  filters?: Filter[];
  /** Data view to use for a classic (DSL) query */
  dataViewId?: string;
  timeRange?: TimeRange;
  tabLabel?: string;
}) => Promise<void>;
