/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useState } from 'react';
import type { EuiDataGridSorting } from '@elastic/eui';
import type { InventoryRow } from '@kbn/entity-inventory-plugin/common';

export const DEFAULT_PAGE_SIZE = 10;
export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

type SortingColumns = EuiDataGridSorting['columns'];

/**
 * The choices a user made in a results table. An unset field means the default, so resetting is
 * clearing the object. The owner of this state outlives the table, which unmounts while a range
 * has no entities or a load failed.
 */
export interface EntityTablePreferences {
  visibleColumns?: string[];
  sortingColumns?: SortingColumns;
  pageSize?: number;
}

export const NO_PREFERENCES: EntityTablePreferences = {};

const NO_SORT: SortingColumns = [];

/**
 * The sort a user chose while the default was shown. EuiDataGrid adds a header sort after the
 * shown ones, so a list that keeps every default entry and adds more is the user's added sort;
 * any other list (the default flipped, removed or reordered) is kept as it is.
 */
const withoutLeadingDefault = (
  nextSortingColumns: SortingColumns,
  defaultSortingColumns: SortingColumns
): SortingColumns => {
  const startsWithDefault =
    defaultSortingColumns.length > 0 &&
    nextSortingColumns.length > defaultSortingColumns.length &&
    defaultSortingColumns.every(
      ({ id, direction }, index) =>
        nextSortingColumns[index].id === id && nextSortingColumns[index].direction === direction
    );
  return startsWithDefault
    ? nextSortingColumns.slice(defaultSortingColumns.length)
    : nextSortingColumns;
};

/**
 * Column visibility, sorting and pagination of one results table. The choices live in
 * `preferences`, kept by the caller and not persisted beyond it (#6330). The table goes back to
 * its first page whenever the rows, the sort or the page size change. `defaultSortingColumns`
 * applies only until the user sorts, and a sort chosen from a column header replaces it; a user who
 * clears the sort gets no sort. Adding a field in the toolbar's sort popover, where the default is
 * listed, also replaces the default. The default applies only while all its columns are visible, so showing or hiding one of them can change the sort and returns the table to its first page.
 */
export const useEntityTableState = ({
  defaultVisibleColumns,
  defaultSortingColumns = NO_SORT,
  rows,
  preferences,
  onPreferencesChange,
}: {
  defaultVisibleColumns: string[];
  defaultSortingColumns?: SortingColumns;
  rows: readonly InventoryRow[];
  preferences: EntityTablePreferences;
  onPreferencesChange: (preferences: EntityTablePreferences) => void;
}) => {
  const { visibleColumns = defaultVisibleColumns, pageSize = DEFAULT_PAGE_SIZE } = preferences;
  // A hidden column does not drive the default sort.
  const shownDefaultSortingColumns = useMemo(
    () =>
      defaultSortingColumns.every(({ id }) => visibleColumns.includes(id))
        ? defaultSortingColumns
        : NO_SORT,
    [defaultSortingColumns, visibleColumns]
  );
  // No sort keeps the server order: last seen, newest first.
  const { sortingColumns = shownDefaultSortingColumns } = preferences;
  const [pageIndex, setPageIndex] = useState(0);

  // Adjusting state while rendering, rather than in an effect, avoids a frame at a stale page. The
  // sort can change without a sort being chosen, when showing or hiding a column turns the default on or off.
  const [pageRows, setPageRows] = useState(rows);
  const [pageSortingColumns, setPageSortingColumns] = useState(sortingColumns);
  if (pageRows !== rows || pageSortingColumns !== sortingColumns) {
    setPageRows(rows);
    setPageSortingColumns(sortingColumns);
    setPageIndex(0);
  }

  const setVisibleColumns = useCallback(
    (nextVisibleColumns: string[]) =>
      onPreferencesChange({ ...preferences, visibleColumns: nextVisibleColumns }),
    [preferences, onPreferencesChange]
  );

  const onSort = useCallback(
    (nextSortingColumns: SortingColumns) => {
      onPreferencesChange({
        ...preferences,
        sortingColumns:
          preferences.sortingColumns === undefined
            ? withoutLeadingDefault(nextSortingColumns, shownDefaultSortingColumns)
            : nextSortingColumns,
      });
      setPageIndex(0);
    },
    [preferences, onPreferencesChange, shownDefaultSortingColumns]
  );

  const onChangeItemsPerPage = useCallback(
    (nextPageSize: number) => {
      onPreferencesChange({ ...preferences, pageSize: nextPageSize });
      setPageIndex(0);
    },
    [preferences, onPreferencesChange]
  );

  const reset = useCallback(() => {
    onPreferencesChange(NO_PREFERENCES);
    setPageIndex(0);
  }, [onPreferencesChange]);

  return {
    visibleColumns,
    setVisibleColumns,
    sortingColumns,
    onSort,
    pageIndex,
    setPageIndex,
    pageSize,
    onChangeItemsPerPage,
    reset,
  };
};
