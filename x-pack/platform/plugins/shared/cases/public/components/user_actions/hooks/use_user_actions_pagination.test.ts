/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { MAX_USER_ACTIONS_PER_PAGE } from '../../../../common/constants';
import { useUserActionsPagination } from './use_user_actions_pagination';
import { useInfiniteFindCaseUserActions } from '../../../containers/use_infinite_find_case_user_actions';

jest.mock('../../../containers/use_infinite_find_case_user_actions');

const useInfiniteFindCaseUserActionsMock = useInfiniteFindCaseUserActions as jest.Mock;

describe('useUserActionsPagination', () => {
  const defaultParams = {
    userActivityQueryParams: {
      type: 'all' as const,
      sortOrder: 'asc' as const,
      page: 1,
      perPage: 10,
    },
    caseId: 'case-1',
    lastPage: 2,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });
  });

  it('returns no pages when loading', () => {
    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.infinitePages).toEqual([]);
    expect(result.current.remainingActionCount).toBe(0);
  });

  it('does not return showBottomList or lastPage', () => {
    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current).not.toHaveProperty('showBottomList');
    expect(result.current).not.toHaveProperty('lastPage');
  });

  it('computes remainingActionCount from pages', () => {
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: {
        pages: [
          { userActions: [{ id: '1' }, { id: '2' }], latestAttachments: [], total: 10 },
          { userActions: [{ id: '3' }], latestAttachments: [], total: 10 },
        ],
      },
      isLoading: false,
      hasNextPage: true,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });

    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.remainingActionCount).toBe(7);
  });

  it('returns every loaded page, keeping each page object', () => {
    const pages = [
      { userActions: [{ id: '1' }], latestAttachments: [{ id: 'a1' }], total: 2 },
      { userActions: [{ id: '2' }], latestAttachments: [{ id: 'a2' }], total: 2 },
    ];
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: { pages },
      isLoading: false,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });

    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.infinitePages).toHaveLength(2);
    expect(result.current.infinitePages[0]).toBe(pages[0]);
    expect(result.current.infinitePages[1]).toBe(pages[1]);
  });

  it('returns 0 for total when there is no data yet', () => {
    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.total).toBe(0);
  });

  it('returns total from the first page, reflecting the current filters', () => {
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: {
        pages: [
          { userActions: [{ id: '1' }], latestAttachments: [], total: 3 },
          { userActions: [{ id: '2' }], latestAttachments: [], total: 3 },
        ],
      },
      isLoading: false,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });

    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.total).toBe(3);
  });

  it('returns 0 for total when the current page has no matches', () => {
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: {
        pages: [{ userActions: [], latestAttachments: [], total: 0 }],
      },
      isLoading: false,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });

    const { result } = renderHook(() => useUserActionsPagination(defaultParams));

    expect(result.current.total).toBe(0);
  });

  describe('showAll', () => {
    const page = (total: number) => ({ userActions: [{ id: '1' }], latestAttachments: [], total });

    it('queries at the maximum page size and fetches every page', () => {
      renderHook(() => useUserActionsPagination({ ...defaultParams, showAll: true }));

      expect(useInfiniteFindCaseUserActionsMock).toHaveBeenCalledWith(
        'case-1',
        expect.objectContaining({ perPage: MAX_USER_ACTIONS_PER_PAGE }),
        true,
        true
      );
    });

    it('keeps the default page size when showAll is off', () => {
      renderHook(() => useUserActionsPagination(defaultParams));

      expect(useInfiniteFindCaseUserActionsMock).toHaveBeenCalledWith(
        'case-1',
        expect.objectContaining({ perPage: 10 }),
        true,
        false
      );
    });

    it('fetches the next page while there is one', () => {
      const fetchNextPage = jest.fn();
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [page(300)] },
        isLoading: false,
        isError: false,
        hasNextPage: true,
        fetchNextPage,
        isFetchingNextPage: false,
      });

      renderHook(() => useUserActionsPagination({ ...defaultParams, showAll: true }));

      expect(fetchNextPage).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['showAll is off', { showAll: false }, { hasNextPage: true }],
      ['a page is already loading', { showAll: true }, { isFetchingNextPage: true }],
      ['there is no next page', { showAll: true }, { hasNextPage: false }],
      ['the last request failed', { showAll: true }, { isError: true }],
      ['the rows are still the previous query', { showAll: true }, { isPreviousData: true }],
    ])('does not fetch when %s', (_, props, state) => {
      const fetchNextPage = jest.fn();
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [page(300)] },
        isLoading: false,
        isError: false,
        hasNextPage: true,
        fetchNextPage,
        isFetchingNextPage: false,
        ...state,
      });

      renderHook(() => useUserActionsPagination({ ...defaultParams, ...props }));

      expect(fetchNextPage).not.toHaveBeenCalled();
    });
  });
});
