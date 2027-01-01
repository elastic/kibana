/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { MAX_OBSERVABLE_VALUE_LENGTH } from '../../../common/constants';
import type { FindObservablesResponse } from '../../../common/types/api';
import { mockObservables } from '../../containers/mock';
import { useFindCaseObservables } from '../../containers/use_find_case_observables';
import { useObservablesList } from './use_observables_list';

jest.mock('../../containers/use_find_case_observables');

const useFindCaseObservablesMock = useFindCaseObservables as jest.Mock;

const CASE_ID = 'case-1';

const queryResult = (
  data: FindObservablesResponse | undefined,
  overrides: Record<string, unknown> = {}
) => ({
  data,
  isInitialLoading: false,
  isFetching: false,
  isError: false,
  isPreviousData: false,
  ...overrides,
});

const lastParams = () => useFindCaseObservablesMock.mock.calls.at(-1)?.[0];

describe('useObservablesList', () => {
  const firstPage = queryResult({ observables: mockObservables, total: 120, cursor: 'page-2' });

  beforeEach(() => {
    jest.clearAllMocks();
    useFindCaseObservablesMock.mockReturnValue(firstPage);
  });

  it('requests the first page, newest first, 50 to a page', () => {
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

    expect(lastParams()).toEqual({
      caseId: CASE_ID,
      params: { perPage: 50, sortField: 'createdAt', sortOrder: 'desc' },
      enabled: true,
    });
    expect(result.current).toEqual(
      expect.objectContaining({
        observables: mockObservables,
        total: 120,
        pageIndex: 0,
        hasPreviousPage: false,
        hasNextPage: true,
      })
    );
  });

  it('sends the search and the chosen types', () => {
    const { result } = renderHook(() =>
      useObservablesList({ caseId: CASE_ID, searchTerm: '10.0', enabled: true })
    );

    act(() => result.current.setSelectedTypeKeys(['observable-type-ipv4']));

    expect(lastParams().params).toEqual(
      expect.objectContaining({ search: '10.0', typeKeys: ['observable-type-ipv4'] })
    );
  });

  it('lists only the observables another case also holds, from the first page, at the page size asked for', () => {
    const { result, rerender } = renderHook(
      ({ inCommonWithCaseId }: { inCommonWithCaseId: string }) =>
        useObservablesList({
          caseId: CASE_ID,
          inCommonWithCaseId,
          enabled: true,
          defaultPageSize: 25,
        }),
      { initialProps: { inCommonWithCaseId: 'other-case-1' } }
    );

    expect(lastParams().params).toEqual({
      perPage: 25,
      inCommonWithCaseId: 'other-case-1',
      sortField: 'createdAt',
      sortOrder: 'desc',
    });

    act(() => result.current.goToNextPage());
    rerender({ inCommonWithCaseId: 'other-case-2' });

    expect(result.current.pageIndex).toBe(0);
    expect(lastParams().params).toEqual(expect.not.objectContaining({ cursor: expect.anything() }));
    expect(lastParams().params.inCommonWithCaseId).toBe('other-case-2');
  });

  it('moves to the next page with its cursor and back to the first', () => {
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

    act(() => result.current.goToNextPage());

    expect(lastParams().params.cursor).toBe('page-2');
    expect(result.current.pageIndex).toBe(1);
    expect(result.current.hasPreviousPage).toBe(true);

    act(() => result.current.goToPreviousPage());

    expect(lastParams().params.cursor).toBeUndefined();
    expect(result.current.pageIndex).toBe(0);
  });

  it('has no next page on the last one', () => {
    useFindCaseObservablesMock.mockReturnValue(
      queryResult({ observables: mockObservables, total: 2, cursor: null })
    );
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

    expect(result.current.hasNextPage).toBe(false);
  });

  it('does not offer the next page of a page still loading', () => {
    useFindCaseObservablesMock.mockReturnValue(
      queryResult(
        { observables: mockObservables, total: 120, cursor: 'page-2' },
        { isPreviousData: true }
      )
    );
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

    expect(result.current.hasNextPage).toBe(false);
  });

  it.each([
    [
      'sort',
      (list: ReturnType<typeof useObservablesList>) =>
        list.setSort({ field: 'value', direction: 'asc' }),
    ],
    ['page size', (list: ReturnType<typeof useObservablesList>) => list.setPageSize(10)],
    [
      'type filter',
      (list: ReturnType<typeof useObservablesList>) =>
        list.setSelectedTypeKeys(['observable-type-ipv4']),
    ],
  ])('goes back to the first page, without the cursor, when the %s changes', (_change, change) => {
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));
    act(() => result.current.goToNextPage());

    act(() => change(result.current));

    expect(lastParams().params.cursor).toBeUndefined();
    expect(result.current.pageIndex).toBe(0);
  });

  it('goes back to the first page when the search changes', () => {
    const { result, rerender } = renderHook(
      ({ searchTerm }: { searchTerm: string }) =>
        useObservablesList({ caseId: CASE_ID, searchTerm, enabled: true }),
      { initialProps: { searchTerm: '' } }
    );
    act(() => result.current.goToNextPage());

    rerender({ searchTerm: '10.0' });

    // The first request for the new search already goes out without the old cursor.
    expect(lastParams().params).toEqual(expect.objectContaining({ search: '10.0' }));
    expect(lastParams().params.cursor).toBeUndefined();
  });

  it('starts from the first page again when going back to an earlier search', () => {
    const { result, rerender } = renderHook(
      ({ searchTerm }: { searchTerm: string }) =>
        useObservablesList({ caseId: CASE_ID, searchTerm, enabled: true }),
      { initialProps: { searchTerm: '' } }
    );
    act(() => result.current.goToNextPage());
    act(() => result.current.goToNextPage());

    rerender({ searchTerm: '10.' });
    rerender({ searchTerm: '' });

    expect(result.current.pageIndex).toBe(0);
    expect(lastParams().params.cursor).toBeUndefined();
  });

  it('starts from the first page again when going back to an earlier sort', () => {
    const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));
    act(() => result.current.goToNextPage());

    act(() => result.current.setSort({ field: 'value', direction: 'asc' }));
    act(() => result.current.setSort({ field: 'createdAt', direction: 'desc' }));

    expect(result.current.pageIndex).toBe(0);
  });

  it('steps back a page when a later page comes back empty', () => {
    const { result, rerender } = renderHook(() =>
      useObservablesList({ caseId: CASE_ID, enabled: true })
    );
    act(() => result.current.goToNextPage());

    useFindCaseObservablesMock.mockReturnValue(
      queryResult({ observables: [], total: 50, cursor: null })
    );
    rerender();

    expect(result.current.pageIndex).toBe(0);
  });

  it('stays on an empty later page while it still shows the previous page', () => {
    const { result, rerender } = renderHook(() =>
      useObservablesList({ caseId: CASE_ID, enabled: true })
    );
    act(() => result.current.goToNextPage());

    useFindCaseObservablesMock.mockReturnValue(
      queryResult({ observables: [], total: 50, cursor: null }, { isPreviousData: true })
    );
    rerender();

    expect(result.current.pageIndex).toBe(1);
  });

  describe('when the next page has a cached empty result', () => {
    const emptyPage = { observables: [], total: 50, cursor: null };
    let nextPage: ReturnType<typeof queryResult>;

    beforeEach(() => {
      nextPage = queryResult(emptyPage, { isFetching: true });
      useFindCaseObservablesMock.mockImplementation(({ params }) =>
        params.cursor === 'page-2' ? nextPage : firstPage
      );
    });

    it('stays on the requested page and shows the row returned by the refetch', () => {
      const { result, rerender } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, enabled: true })
      );
      act(() => result.current.goToNextPage());
      expect(result.current.pageIndex).toBe(1);

      const observables = mockObservables.slice(0, 1);
      nextPage = queryResult({ observables, total: 51, cursor: null });
      rerender();

      expect(result.current.pageIndex).toBe(1);
      expect(result.current.observables).toEqual(observables);
    });

    it('shows the refetch error and lets the user return to the previous page', () => {
      const { result, rerender } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, enabled: true })
      );
      act(() => result.current.goToNextPage());

      nextPage = queryResult(emptyPage, { isError: true });
      rerender();

      expect(result.current.pageIndex).toBe(1);
      expect(result.current.isError).toBe(true);
      expect(result.current.hasPreviousPage).toBe(true);

      act(() => result.current.goToPreviousPage());

      expect(lastParams().params.cursor).toBeUndefined();
      expect(result.current.pageIndex).toBe(0);
      expect(result.current.observables).toEqual(mockObservables);
    });
  });

  it('does not request a search longer than any stored value, and finds nothing', () => {
    const { result } = renderHook(() =>
      useObservablesList({
        caseId: CASE_ID,
        searchTerm: 'a'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1),
        enabled: true,
      })
    );

    expect(lastParams().enabled).toBe(false);
    expect(result.current.total).toBe(0);
    expect(result.current.observables).toEqual([]);
  });

  describe('searchMatchesNone', () => {
    const noMatches = queryResult({ observables: [], total: 0, cursor: null });

    it('is set when a search finds no observable', () => {
      useFindCaseObservablesMock.mockReturnValue(noMatches);
      const { result } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, searchTerm: 'foobar', enabled: true })
      );

      expect(result.current.searchMatchesNone).toBe(true);
    });

    it('is not set without a search', () => {
      useFindCaseObservablesMock.mockReturnValue(noMatches);
      const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

      expect(result.current.searchMatchesNone).toBe(false);
    });

    it('is not set while the first page of the search loads', () => {
      useFindCaseObservablesMock.mockReturnValue(
        queryResult(undefined, { isInitialLoading: true, isFetching: true })
      );
      const { result } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, searchTerm: 'foobar', enabled: true })
      );

      expect(result.current.searchMatchesNone).toBe(false);
    });

    it('is not set when the search failed, so the error stays on screen', () => {
      useFindCaseObservablesMock.mockReturnValue(queryResult(undefined, { isError: true }));
      const { result } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, searchTerm: 'foobar', enabled: true })
      );

      expect(result.current.searchMatchesNone).toBe(false);
    });

    it('is not set while a type filter is chosen, so the filter can be cleared', () => {
      useFindCaseObservablesMock.mockReturnValue(noMatches);
      const { result } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, searchTerm: 'foobar', enabled: true })
      );

      act(() => result.current.setSelectedTypeKeys(['observable-type-ipv4']));

      expect(result.current.searchMatchesNone).toBe(false);
    });
  });

  describe('isFiltered', () => {
    it('is not set without a search or type filter', () => {
      const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

      expect(result.current.isFiltered).toBe(false);
    });

    it('is set while a search is set', () => {
      const { result } = renderHook(() =>
        useObservablesList({ caseId: CASE_ID, searchTerm: '10.0', enabled: true })
      );

      expect(result.current.isFiltered).toBe(true);
    });

    it('is set while a type filter is chosen', () => {
      const { result } = renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: true }));

      act(() => result.current.setSelectedTypeKeys(['observable-type-ipv4']));

      expect(result.current.isFiltered).toBe(true);
    });
  });

  it('does not request anything while disabled', () => {
    renderHook(() => useObservablesList({ caseId: CASE_ID, enabled: false }));

    expect(lastParams().enabled).toBe(false);
  });
});
