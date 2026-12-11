/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { InventoryType, ListResponse } from '@kbn/entity-inventory-plugin/common';
import { useEntitySparklines } from '../../hooks/use_entity_sparklines';
import { getDefaultVisibleColumns } from '../../utils/get_default_visible_columns';
import { sortEntityRows } from '../../utils/sort_entity_rows';
import type { EntityTablePreferences } from './use_entity_table_state';
import { useEntityTableState } from './use_entity_table_state';

/**
 * The state of one entity type's results table and the metric series of the rows on its current
 * page. It is called by the owner of the section, so what the series request reports is read
 * there and is not copied up from the grid.
 */
export const useEntityTable = ({
  entityType,
  list,
  isListLoading,
  preferences,
  onPreferencesChange,
}: {
  entityType: InventoryType;
  list: ListResponse;
  /** True while the list reloads; the sparklines wait for its new rows. */
  isListLoading: boolean;
  /** The column, sort and page size choices; the caller keeps them while the table is unmounted. */
  preferences: EntityTablePreferences;
  onPreferencesChange: (preferences: EntityTablePreferences) => void;
}) => {
  const { type, defaultColumns } = entityType;
  const { columns, rows } = list;

  const shownColumns = useMemo(() => columns.filter(({ kind }) => kind !== 'id'), [columns]);
  const columnKinds = useMemo(
    () => new Map(shownColumns.map(({ name, kind }) => [name, kind])),
    [shownColumns]
  );
  const defaultVisibleColumns = useMemo(
    () =>
      getDefaultVisibleColumns(
        defaultColumns,
        shownColumns.map(({ name }) => name)
      ),
    [defaultColumns, shownColumns]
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
  } = useEntityTableState({ defaultVisibleColumns, rows, preferences, onPreferencesChange });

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
    sourceProblems,
  } = useEntitySparklines({ entityType: type, list, visibleRows, isListLoading });

  return {
    shownColumns,
    columnKinds,
    defaultVisibleColumns,
    knownVisibleColumns,
    setVisibleColumns,
    knownSortingColumns,
    onSort,
    sortedRows,
    pageIndex,
    setPageIndex,
    pageSize,
    onChangeItemsPerPage,
    reset,
    seriesByEntityId,
    isSeriesLoading,
    sourceProblems,
  };
};

export type EntityTableModel = ReturnType<typeof useEntityTable>;
