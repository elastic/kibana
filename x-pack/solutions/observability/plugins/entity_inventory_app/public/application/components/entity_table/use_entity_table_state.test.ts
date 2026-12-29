/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { EuiDataGridSorting } from '@elastic/eui';
import type { EntityTablePreferences } from './use_entity_table_state';
import { NO_PREFERENCES, useEntityTableState } from './use_entity_table_state';

const ROWS = [{ 'entity.id': 'a' }];
const DEFAULT_SORT: EuiDataGridSorting['columns'] = [{ id: 'alert_count', direction: 'desc' }];
const USER_SORT: EuiDataGridSorting['columns'] = [{ id: 'name', direction: 'asc' }];

const renderState = (
  preferences: EntityTablePreferences,
  defaultSortingColumns?: EuiDataGridSorting['columns']
) => {
  const onPreferencesChange = jest.fn();
  const hook = renderHook(
    ({ nextPreferences }: { nextPreferences: EntityTablePreferences }) =>
      useEntityTableState({
        defaultVisibleColumns: ['name', 'alert_count'],
        defaultSortingColumns,
        rows: ROWS,
        preferences: nextPreferences,
        onPreferencesChange,
      }),
    { initialProps: { nextPreferences: preferences } }
  );
  return { ...hook, onPreferencesChange };
};

describe('useEntityTableState sorting', () => {
  it('has no sort without a user sort or a default', () => {
    const { result } = renderState(NO_PREFERENCES);

    expect(result.current.sortingColumns).toEqual([]);
  });

  // The metric series are requested for the visible rows, so rows that change identity on every
  // render would send a request on every render.
  it('keeps the same sorting columns across renders while the user has not sorted', () => {
    const { result, rerender } = renderState(NO_PREFERENCES);
    const { sortingColumns } = result.current;

    rerender({ nextPreferences: NO_PREFERENCES });

    expect(result.current.sortingColumns).toBe(sortingColumns);
  });

  it('uses the default sort when the user has not chosen one', () => {
    const { result } = renderState(NO_PREFERENCES, DEFAULT_SORT);

    expect(result.current.sortingColumns).toEqual(DEFAULT_SORT);
  });

  it('uses the user sort over the default', () => {
    const { result } = renderState({ sortingColumns: USER_SORT }, DEFAULT_SORT);

    expect(result.current.sortingColumns).toEqual(USER_SORT);
  });

  it('keeps no sort when the user cleared the sort', () => {
    const { result } = renderState({ sortingColumns: [] }, DEFAULT_SORT);

    expect(result.current.sortingColumns).toEqual([]);
  });

  it('returns to the default sort on reset', () => {
    const { result, rerender, onPreferencesChange } = renderState(
      { sortingColumns: USER_SORT },
      DEFAULT_SORT
    );

    act(() => result.current.reset());
    const [[nextPreferences]] = onPreferencesChange.mock.calls;
    rerender({ nextPreferences });

    expect(result.current.sortingColumns).toEqual(DEFAULT_SORT);
  });

  it('has no sort when a default sort column is hidden', () => {
    const { result } = renderState({ visibleColumns: ['name'] }, DEFAULT_SORT);

    expect(result.current.sortingColumns).toEqual([]);
  });

  it('uses the default sort again when its column is shown', () => {
    const { result, rerender } = renderState({ visibleColumns: ['name'] }, DEFAULT_SORT);

    rerender({ nextPreferences: { visibleColumns: ['name', 'alert_count'] } });

    expect(result.current.sortingColumns).toEqual(DEFAULT_SORT);
  });

  it('keeps the user sort on a hidden column', () => {
    const userSort: EuiDataGridSorting['columns'] = [{ id: 'size', direction: 'asc' }];
    const { result } = renderState(
      { visibleColumns: ['name'], sortingColumns: userSort },
      DEFAULT_SORT
    );

    expect(result.current.sortingColumns).toEqual(userSort);
  });

  // EuiDataGrid's header sort adds the column after the shown sort, which starts with the default.
  it('stores only the sort added after the default when the user has not chosen one', () => {
    const { result, onPreferencesChange } = renderState(NO_PREFERENCES, DEFAULT_SORT);

    act(() => result.current.onSort([...DEFAULT_SORT, ...USER_SORT]));

    expect(onPreferencesChange).toHaveBeenCalledWith({ sortingColumns: USER_SORT });
  });

  it('adds a sort after the one the user chose', () => {
    const { result, onPreferencesChange } = renderState(
      { sortingColumns: USER_SORT },
      DEFAULT_SORT
    );
    const nextSort: EuiDataGridSorting['columns'] = [
      ...USER_SORT,
      { id: 'size', direction: 'desc' },
    ];

    act(() => result.current.onSort(nextSort));

    expect(onPreferencesChange).toHaveBeenCalledWith({ sortingColumns: nextSort });
  });

  it('keeps the default when the user chose it again after their own sort', () => {
    const { result, onPreferencesChange } = renderState(
      { sortingColumns: USER_SORT },
      DEFAULT_SORT
    );
    const nextSort = [...DEFAULT_SORT, ...USER_SORT];

    act(() => result.current.onSort(nextSort));

    expect(onPreferencesChange).toHaveBeenCalledWith({ sortingColumns: nextSort });
  });

  it.each([
    ['flips the default', [{ id: 'alert_count', direction: 'asc' }]],
    ['removes the default', []],
  ] as Array<[string, EuiDataGridSorting['columns']]>)(
    'stores the sort as it is when the user %s',
    (_, nextSort) => {
      const { result, onPreferencesChange } = renderState(NO_PREFERENCES, DEFAULT_SORT);

      act(() => result.current.onSort(nextSort));

      expect(onPreferencesChange).toHaveBeenCalledWith({ sortingColumns: nextSort });
    }
  );

  it('stores the sort as it is when it does not start with the default', () => {
    const { result, onPreferencesChange } = renderState(NO_PREFERENCES, DEFAULT_SORT);
    const nextSort: EuiDataGridSorting['columns'] = [
      { id: 'alert_count', direction: 'asc' },
      ...USER_SORT,
    ];

    act(() => result.current.onSort(nextSort));

    expect(onPreferencesChange).toHaveBeenCalledWith({ sortingColumns: nextSort });
  });
});

describe('useEntityTableState paging', () => {
  it('goes back to the first page when hiding a default sort column drops the default sort', () => {
    const { result, rerender } = renderState(NO_PREFERENCES, DEFAULT_SORT);
    act(() => result.current.setPageIndex(2));

    rerender({ nextPreferences: { visibleColumns: ['name'] } });

    expect(result.current.sortingColumns).toEqual([]);
    expect(result.current.pageIndex).toBe(0);
  });

  it('goes back to the first page when showing the default sort column brings the default back', () => {
    const { result, rerender } = renderState({ visibleColumns: ['name'] }, DEFAULT_SORT);
    act(() => result.current.setPageIndex(2));

    rerender({ nextPreferences: { visibleColumns: ['name', 'alert_count'] } });

    expect(result.current.sortingColumns).toEqual(DEFAULT_SORT);
    expect(result.current.pageIndex).toBe(0);
  });

  it('stays on the page when the visible columns change without changing the sort', () => {
    const { result, rerender } = renderState({ sortingColumns: USER_SORT }, DEFAULT_SORT);
    act(() => result.current.setPageIndex(2));

    rerender({ nextPreferences: { sortingColumns: USER_SORT, visibleColumns: ['name'] } });

    expect(result.current.pageIndex).toBe(2);
  });

  it('stays on the page when a column that does not drive the sort is hidden', () => {
    const { result, rerender } = renderState(NO_PREFERENCES, DEFAULT_SORT);
    act(() => result.current.setPageIndex(2));

    rerender({ nextPreferences: { visibleColumns: ['alert_count'] } });

    expect(result.current.sortingColumns).toEqual(DEFAULT_SORT);
    expect(result.current.pageIndex).toBe(2);
  });
});
