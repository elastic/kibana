/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { usePagination, useSorting } from './use_pagination_and_sorting';

describe('useSorting', () => {
  it('sorts by @timestamp descending by default', () => {
    const { result } = renderHook(() => useSorting());

    expect(result.current.sorting).toEqual({
      sort: { field: '@timestamp', direction: 'desc' },
      enableAllColumns: true,
    });
    expect(result.current.sortConfig).toEqual([{ '@timestamp': 'desc' }]);
  });

  it('replaces the sort and rebuilds the sort config, keeping the other settings', () => {
    const { result } = renderHook(() => useSorting());

    act(() => result.current.setSorting({ field: 'kibana.alert.rule.name', direction: 'asc' }));

    expect(result.current.sorting).toEqual({
      sort: { field: 'kibana.alert.rule.name', direction: 'asc' },
      enableAllColumns: true,
    });
    expect(result.current.sortConfig).toEqual([{ 'kibana.alert.rule.name': 'asc' }]);
  });
});

describe('usePagination', () => {
  it('starts on the first page with the smallest page size', () => {
    const { result } = renderHook(() => usePagination());

    expect(result.current.pagination).toEqual({ pageIndex: 0, pageSize: 5 });
    expect(result.current.pageSizeOptions).toEqual([5, 10, 20]);
  });

  it('replaces the pagination state', () => {
    const { result } = renderHook(() => usePagination());

    act(() => result.current.setPagination({ pageIndex: 2, pageSize: 20 }));

    expect(result.current.pagination).toEqual({ pageIndex: 2, pageSize: 20 });
  });

  it('keeps the same object between renders while the pagination is unchanged', () => {
    const { result, rerender } = renderHook(() => usePagination());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
