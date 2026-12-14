/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo } from 'react';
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
import type { SourceProblem } from '../../utils/list_source_problems';
import {
  ALERT_COUNT_COLUMN_ID,
  areAlertCountsKnown,
  getAlertCountsProblem,
  withAlertCounts,
} from '../../utils/alert_counts';
import { getDefaultVisibleColumns } from '../../utils/get_default_visible_columns';
import { getEntityNameFallback } from '../../utils/get_entity_name_fallback';
import { formatCellValue } from '../../utils/format_cell_value';
import { sortEntityRows } from '../../utils/sort_entity_rows';
import { AlertCountCell, EntityCell } from './entity_table_cells';
import { ALERTS_COLUMN_LABEL, RESET_TO_DEFAULT_LABEL, getTableAriaLabel } from './translations';
import type { EntityTablePreferences } from './use_entity_table_state';
import { PAGE_SIZE_OPTIONS, useEntityTableState } from './use_entity_table_state';
import { BadgeCell } from './badge_cell';
import { isBadgeColumn } from './badge_columns';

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
const METRIC_COLUMN_WIDTH = 180;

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
  /** True while the list reloads; the sparklines wait for its new rows. */
  isListLoading: boolean;
  /** The column, sort and page size choices; the caller keeps them while the table is unmounted. */
  preferences: EntityTablePreferences;
  onPreferencesChange: (preferences: EntityTablePreferences) => void;
  onDetailsSourceProblemsChange: (problems: SourceProblem[]) => void;
}

const NO_SOURCE_PROBLEMS: SourceProblem[] = [];

/**
 * One entity type's results as a data grid. It shows the type's default columns in declared order,
 * or every column of the response in response order when the type declares none, with the
 * entities' active alert counts third; the entity id column, and a response column named like the
 * alerts column, are never shown. Headers use the type's
 * column labels. When the type declares default columns, the first one names the entity and falls
 * back to the first identity field with a value. Sorting and pagination run over the loaded rows,
 * most alerts first until the user sorts.
 */
export const EntityDataGrid = ({
  entityType,
  list,
  isListLoading,
  preferences,
  onPreferencesChange,
  onDetailsSourceProblemsChange,
}: EntityDataGridProps) => {
  const {
    services: { uiSettings },
  } = useKibana();
  const { type, name: typeName, identityFields, defaultColumns, columns: typeColumns } = entityType;
  const dateFormat: string = uiSettings.get(UI_SETTINGS.DATE_FORMAT);

  // A response column named like the app's alerts column would give two columns the same id.
  const shownColumns = useMemo(
    () => list.columns.filter(({ name, kind }) => kind !== 'id' && name !== ALERT_COUNT_COLUMN_ID),
    [list.columns]
  );
  const shownColumnNames = useMemo(() => shownColumns.map(({ name }) => name), [shownColumns]);
  // The alert counts go third among the default columns, unless the type's counts are unusable, as
  // they can never show; the column stays in the column selector.
  const areCountsUnusable = getAlertCountsProblem(list.alertCounts) === 'unusable';
  const defaultVisibleColumns = useMemo(() => {
    const defaults = getDefaultVisibleColumns(defaultColumns, shownColumnNames);
    return areCountsUnusable ? defaults : withAlertColumn(defaults, ALERT_COUNT_COLUMN_ID);
  }, [defaultColumns, shownColumnNames, areCountsUnusable]);
  // The first declared default column names the entity, when the response has it.
  const nameColumnId = useMemo(() => {
    const [firstDefault] = defaultColumns ?? [];
    return firstDefault !== undefined && shownColumnNames.includes(firstDefault)
      ? firstDefault
      : undefined;
  }, [defaultColumns, shownColumnNames]);
  // The count joins the rows so it sorts like any column.
  const rows = useMemo(
    () => withAlertCounts(list.rows, list.alertCounts),
    [list.rows, list.alertCounts]
  );
  // With unknown counts the default sort gives way to the server order.
  const areCountsKnown = areAlertCountsKnown(list.alertCounts);
  // The `_list` response carries no labels; the type's columns do.
  const columnLabels = useMemo(
    () => new Map(typeColumns.map(({ name, label }) => [name, label])),
    [typeColumns]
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
  // The default columns lead so a column the user turns on is added after them, not before the
  // name; the rest keep response order. The alert counts column goes third among them.
  const columns = useMemo<EuiDataGridColumn[]>(() => {
    const defaultRanks = new Map(defaultVisibleColumns.map((name, index) => [name, index]));
    const rank = (name: string) => defaultRanks.get(name) ?? defaultRanks.size;
    const responseColumns = [...shownColumns]
      .sort((a, b) => rank(a.name) - rank(b.name))
      .map<EuiDataGridColumn>(({ name, kind }) => ({
        id: name,
        displayAsText: columnLabels.get(name) ?? name,
        isSortable: true,
        initialWidth: getInitialColumnWidth(kind),
      }));
    return withAlertColumn(responseColumns, ALERT_COLUMN);
  }, [defaultVisibleColumns, shownColumns, columnLabels]);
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

  const visibleRows = useMemo(
    () => sortedRows.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize),
    [sortedRows, pageIndex, pageSize]
  );
  const {
    data: seriesByEntityId,
    loading: isSeriesLoading,
    sourceProblems: detailsSourceProblems,
  } = useEntitySparklines({
    entityType: type,
    list,
    visibleRows,
    isListLoading,
  });
  useEffect(() => {
    onDetailsSourceProblemsChange(detailsSourceProblems);
    return () => onDetailsSourceProblemsChange(NO_SOURCE_PROBLEMS);
  }, [detailsSourceProblems, onDetailsSourceProblemsChange]);
  const entityIdField = useMemo(() => getEntityIdField(list.columns), [list.columns]);

  const renderCellValue = useCallback(
    ({ rowIndex, columnId }: EuiDataGridCellValueElementProps) => {
      const row = sortedRows[rowIndex];
      if (!row) {
        return null;
      }
      if (columnId === ALERT_COUNT_COLUMN_ID) {
        return <AlertCountCell value={row[columnId]} />;
      }
      const value = row[columnId];
      // The entity's own name column stays text, so its identity fallback reads as a name.
      if (columnId !== nameColumnId && isBadgeColumn(columnId)) {
        return <BadgeCell value={value} />;
      }
      const usesNameFallback = columnId === nameColumnId && formatCellValue(value) === null;
      const kind = usesNameFallback ? undefined : columnKinds.get(columnId);
      const entityId =
        kind === 'metric' && entityIdField ? getEntityId(row, entityIdField) : undefined;
      // The fallback is an identity value, so it is shown as text whatever the name column's kind.
      return (
        <EntityCell
          value={usesNameFallback ? getEntityNameFallback(row, identityFields) : value}
          kind={kind}
          unit={usesNameFallback ? undefined : columnUnits.get(columnId)}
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
      nameColumnId,
      identityFields,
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
