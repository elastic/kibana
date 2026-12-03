/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import type {
  EuiDataGridColumn,
  EuiDataGridCellValueElementProps,
  EuiDataGridSorting,
  EuiDataGridStyle,
  EuiDataGridToolBarVisibilityOptions,
} from '@elastic/eui';
import { EuiButtonEmpty, EuiDataGrid, EuiPanel } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { UI_SETTINGS } from '@kbn/data-service';
import type {
  InventoryType,
  ListResponse,
  OutputColumnKind,
} from '@kbn/entity-inventory-plugin/common';
import {
  ENTITY_INVENTORY_EBT_ACTIONS,
  ENTITY_INVENTORY_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { ALERT_COUNT_COLUMN_ID, withAlertCounts } from '../../utils/alert_counts';
import { sortEntityRows } from '../../utils/sort_entity_rows';
import { AlertCountCell, EntityCell } from './entity_table_cells';
import { ALERTS_COLUMN_LABEL, RESET_TO_DEFAULT_LABEL, getTableAriaLabel } from './translations';
import type { EntityTablePreferences } from './use_entity_table_state';
import { PAGE_SIZE_OPTIONS, useEntityTableState } from './use_entity_table_state';

/** Row rules only and a shaded header, as in the design's list tables. */
const GRID_STYLE: EuiDataGridStyle = {
  border: 'horizontal',
  header: 'shade',
  stripes: false,
  fontSize: 'm',
  cellPadding: 'm',
};

/** Wide enough for the full timestamp, which the grid would otherwise truncate. */
const LAST_SEEN_COLUMN_WIDTH = 230;

const getInitialColumnWidth = (kind: OutputColumnKind): number | undefined =>
  kind === 'last_seen' ? LAST_SEEN_COLUMN_WIDTH : undefined;

/** The design shows the alerts third; with fewer shown columns they go last. */
const ALERT_COLUMN_INDEX = 2;

const withAlertColumn = <T,>(shown: readonly T[], alertColumn: T): T[] => [
  ...shown.slice(0, ALERT_COLUMN_INDEX),
  alertColumn,
  ...shown.slice(ALERT_COLUMN_INDEX),
];

/** Most alerts first, the design's default; the server order breaks ties. */
const ALERT_COUNT_SORT: EuiDataGridSorting['columns'] = [
  { id: ALERT_COUNT_COLUMN_ID, direction: 'desc' },
];

const ALERT_COLUMN: EuiDataGridColumn = {
  id: ALERT_COUNT_COLUMN_ID,
  displayAsText: ALERTS_COLUMN_LABEL,
  isSortable: true,
};

export interface EntityDataGridProps {
  entityType: InventoryType;
  list: ListResponse;
  /** The column, sort and page size choices; the caller keeps them while the table is unmounted. */
  preferences: EntityTablePreferences;
  onPreferencesChange: (preferences: EntityTablePreferences) => void;
}

/**
 * One entity type's results as a data grid, with the columns of the response in response order,
 * except the entity id column, which is not shown, and the entities' active alert counts third.
 * Sorting and pagination run over the loaded rows, most alerts first until the user sorts.
 */
export const EntityDataGrid = ({
  entityType,
  list,
  preferences,
  onPreferencesChange,
}: EntityDataGridProps) => {
  const {
    services: { uiSettings },
  } = useKibana();
  const { type, name: typeName } = entityType;
  const dateFormat: string = uiSettings.get(UI_SETTINGS.DATE_FORMAT);

  const shownColumns = useMemo(
    () => list.columns.filter(({ kind }) => kind !== 'id'),
    [list.columns]
  );
  const defaultVisibleColumns = useMemo(
    () =>
      withAlertColumn(
        shownColumns.map(({ name }) => name),
        ALERT_COUNT_COLUMN_ID
      ),
    [shownColumns]
  );
  // The count joins the rows so it sorts like any column.
  const rows = useMemo(
    () => withAlertCounts(list.rows, list.alertCounts),
    [list.rows, list.alertCounts]
  );
  // Unknown counts are null on every row; the default sort then gives way to the server order.
  const areCountsKnown = useMemo(
    () => rows.some((row) => row[ALERT_COUNT_COLUMN_ID] !== null),
    [rows]
  );
  const {
    visibleColumns,
    setVisibleColumns,
    sortingColumns,
    onSort,
    pageIndex,
    setPageIndex,
    pageSize,
    onChangeItemsPerPage,
    reset,
  } = useEntityTableState({
    defaultVisibleColumns,
    defaultSortingColumns: areCountsKnown ? ALERT_COUNT_SORT : undefined,
    rows,
    preferences,
    onPreferencesChange,
  });

  const columnKinds = useMemo(
    () => new Map(shownColumns.map(({ name, kind }) => [name, kind])),
    [shownColumns]
  );
  const columnUnits = useMemo(
    () => new Map(shownColumns.map(({ name, unit }) => [name, unit])),
    [shownColumns]
  );
  const columns = useMemo<EuiDataGridColumn[]>(
    () =>
      withAlertColumn(
        shownColumns.map<EuiDataGridColumn>((column) => ({
          id: column.name,
          isSortable: true,
          initialWidth: getInitialColumnWidth(column.kind),
        })),
        ALERT_COLUMN
      ),
    [shownColumns]
  );
  const columnIds = useMemo(() => new Set(columns.map(({ id }) => id)), [columns]);
  // A kept choice can name a column that a later response of the type does not have.
  const knownVisibleColumns = useMemo(
    () => visibleColumns.filter((id) => columnIds.has(id)),
    [visibleColumns, columnIds]
  );

  const knownSortingColumns = useMemo(
    () => sortingColumns.filter(({ id }) => columnIds.has(id)),
    [sortingColumns, columnIds]
  );

  const sortedRows = useMemo(
    () => sortEntityRows(rows, knownSortingColumns),
    [rows, knownSortingColumns]
  );

  const renderCellValue = useCallback(
    ({ rowIndex, columnId }: EuiDataGridCellValueElementProps) => {
      const row = sortedRows[rowIndex];
      if (!row) {
        return null;
      }
      if (columnId === ALERT_COUNT_COLUMN_ID) {
        return <AlertCountCell value={row[columnId]} />;
      }
      return (
        <EntityCell
          value={row[columnId]}
          kind={columnKinds.get(columnId)}
          unit={columnUnits.get(columnId)}
          dateFormat={dateFormat}
        />
      );
    },
    [sortedRows, columnKinds, columnUnits, dateFormat]
  );

  const toolbarVisibility = useMemo<EuiDataGridToolBarVisibilityOptions>(
    () => ({
      showColumnSelector: { allowHide: true, allowReorder: true },
      showSortSelector: true,
      showDisplaySelector: false,
      showFullScreenSelector: false,
      additionalControls: {
        right: (
          <EuiButtonEmpty
            size="xs"
            color="text"
            iconType="undo"
            onClick={reset}
            data-test-subj="entityInventoryTableReset"
            {...getEbtProps({
              action: ENTITY_INVENTORY_EBT_ACTIONS.RESET_TABLE,
              element: ENTITY_INVENTORY_EBT_ELEMENTS.ENTITY_TABLE,
              detail: type,
            })}
          >
            {RESET_TO_DEFAULT_LABEL}
          </EuiButtonEmpty>
        ),
      },
    }),
    [type, reset]
  );

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      data-test-subj="entityInventoryTable"
      data-entity-type={type}
    >
      <EuiDataGrid
        aria-label={getTableAriaLabel(typeName)}
        columns={columns}
        columnVisibility={{ visibleColumns: knownVisibleColumns, setVisibleColumns }}
        gridStyle={GRID_STYLE}
        rowCount={sortedRows.length}
        renderCellValue={renderCellValue}
        sorting={{ columns: knownSortingColumns, onSort }}
        pagination={{
          pageIndex,
          pageSize,
          pageSizeOptions: PAGE_SIZE_OPTIONS,
          onChangePage: setPageIndex,
          onChangeItemsPerPage,
        }}
        toolbarVisibility={toolbarVisibility}
      />
    </EuiPanel>
  );
};
