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
  EuiDataGridStyle,
  EuiDataGridToolBarVisibilityOptions,
} from '@elastic/eui';
import { EuiButtonEmpty, EuiDataGrid, EuiPanel } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { UI_SETTINGS } from '@kbn/data-service';
import type {
  InventoryType,
  ListResponse,
  MetricSeriesByEntityId,
  MetricSeriesPoint,
  OutputColumnKind,
} from '@kbn/entity-inventory-plugin/common';
import {
  ENTITY_INVENTORY_EBT_ACTIONS,
  ENTITY_INVENTORY_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { useKibana } from '../../../hooks/use_kibana';
import { useEntitySparklines } from '../../hooks/use_entity_sparklines';
import { getEntityId, getEntityIdField } from '../../utils/get_entity_id';
import { sortEntityRows } from '../../utils/sort_entity_rows';
import { EntityCell } from './entity_table_cells';
import {
  RESET_TO_DEFAULT_LABEL,
  getTableAriaLabel,
} from './translations';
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

/** Holds the value beside its sparkline, leaving the identity columns to absorb the remaining grid width. */
const METRIC_COLUMN_WIDTH = 240;

const COLUMN_WIDTH_BY_KIND: Readonly<Partial<Record<OutputColumnKind, number>>> = {
  last_seen: LAST_SEEN_COLUMN_WIDTH,
  metric: METRIC_COLUMN_WIDTH,
};

const getInitialColumnWidth = (kind: OutputColumnKind): number | undefined =>
  COLUMN_WIDTH_BY_KIND[kind];

const getMetricSeries = (
  seriesByEntityId: MetricSeriesByEntityId,
  entityId: string,
  columnId: string
): MetricSeriesPoint[] | undefined => {
  if (!Object.hasOwn(seriesByEntityId, entityId)) {
    return undefined;
  }
  const seriesByColumn = seriesByEntityId[entityId];
  return Object.hasOwn(seriesByColumn, columnId) ? seriesByColumn[columnId] : undefined;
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
 * except the entity id column, which is not shown.
 * Sorting and pagination run over the loaded rows.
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
  const defaultVisibleColumns = useMemo(() => shownColumns.map(({ name }) => name), [shownColumns]);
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
    rows: list.rows,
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
      shownColumns.map((column) => ({
        id: column.name,
        isSortable: true,
        initialWidth: getInitialColumnWidth(column.kind),
      })),
    [shownColumns]
  );
  // A kept choice can name a column that a later response of the type does not have.
  const knownVisibleColumns = useMemo(
    () => visibleColumns.filter((id) => columnKinds.has(id)),
    [visibleColumns, columnKinds]
  );

  const knownSortingColumns = useMemo(
    () => sortingColumns.filter(({ id }) => columnKinds.has(id)),
    [sortingColumns, columnKinds]
  );

  const sortedRows = useMemo(
    () => sortEntityRows(list.rows, knownSortingColumns),
    [list.rows, knownSortingColumns]
  );

  const visibleRows = useMemo(
    () => sortedRows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize),
    [sortedRows, pageIndex, pageSize]
  );
  const { data: seriesByEntityId, loading: isSeriesLoading } = useEntitySparklines({
    entityType: type,
    list,
    visibleRows,
  });
  const entityIdField = useMemo(() => getEntityIdField(list.columns), [list.columns]);
  
  const renderCellValue = useCallback(
    ({ rowIndex, columnId }: EuiDataGridCellValueElementProps) => {
      const row = sortedRows[rowIndex];
      if (!row) {
        return null;
      }
      const kind = columnKinds.get(columnId);
      const entityId =
        kind === 'metric' && entityIdField ? getEntityId(row, entityIdField) : undefined;
      return (
        <EntityCell
          value={row[columnId]}
          kind={kind}
          unit={columnUnits.get(columnId)}
          dateFormat={dateFormat}
          series={
            entityId === undefined
              ? undefined
              : getMetricSeries(seriesByEntityId, entityId, columnId)
          }
          isSeriesLoading={isSeriesLoading}
        />
      );
    },
    [
      sortedRows,
      columnKinds,
      columnUnits,
      dateFormat,
      entityIdField,
      seriesByEntityId,
      isSeriesLoading,
    ]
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
