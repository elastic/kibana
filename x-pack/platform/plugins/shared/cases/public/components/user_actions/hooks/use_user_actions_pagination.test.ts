/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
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

  it('returns empty arrays when loading', () => {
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

  it('returns the loaded pages as they are', () => {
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

    expect(result.current.infinitePages).toBe(pages);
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
    const fetchNextPage = jest.fn();
    const showAllParams = {
      ...defaultParams,
      userActivityQueryParams: {
        ...defaultParams.userActivityQueryParams,
        perPage: 100,
        showAll: true,
      },
    };

    const mockInfiniteQuery = ({
      loadedPages = 1,
      hasNextPage,
      isFetchingNextPage = false,
      isError = false,
      isPreviousData = false,
    }: {
      loadedPages?: number;
      hasNextPage: boolean;
      isFetchingNextPage?: boolean;
      isError?: boolean;
      isPreviousData?: boolean;
    }) => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: {
          pages: Array.from({ length: loadedPages }, (_, index) => ({
            userActions: [{ id: `${index}` }],
            latestAttachments: [],
            total: 250,
          })),
        },
        isLoading: false,
        isError,
        hasNextPage,
        fetchNextPage,
        isFetchingNextPage,
        isPreviousData,
      });
    };

    it('fetches the next page by itself when there is one', () => {
      mockInfiniteQuery({ hasNextPage: true });

      renderHook(() => useUserActionsPagination(showAllParams));

      expect(fetchNextPage).toHaveBeenCalledTimes(1);
    });

    it('keeps fetching, one page at a time, until there is no next page', () => {
      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true });
      const { rerender } = renderHook(() => useUserActionsPagination(showAllParams));
      expect(fetchNextPage).toHaveBeenCalledTimes(1);

      // Nothing changed: no second request for the same page.
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(1);

      // Page 2 is on its way.
      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true, isFetchingNextPage: true });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(1);

      // Page 2 arrived and page 3 exists.
      mockInfiniteQuery({ loadedPages: 2, hasNextPage: true });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(2);

      // Page 3 is on its way, then arrives as the last page.
      mockInfiniteQuery({ loadedPages: 2, hasNextPage: true, isFetchingNextPage: true });
      rerender();
      mockInfiniteQuery({ loadedPages: 3, hasNextPage: false });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(2);
    });

    it('fetches the next page when a page arrived without a "fetching" render in between', () => {
      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true });
      const { rerender } = renderHook(() => useUserActionsPagination(showAllParams));
      expect(fetchNextPage).toHaveBeenCalledTimes(1);

      // React can merge "fetching" and "arrived" into one render when the response is instant.
      mockInfiniteQuery({ loadedPages: 2, hasNextPage: true });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(2);
    });

    it('stops when a page fails', () => {
      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true });
      const { rerender } = renderHook(() => useUserActionsPagination(showAllParams));
      expect(fetchNextPage).toHaveBeenCalledTimes(1);

      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true, isFetchingNextPage: true });
      rerender();
      mockInfiniteQuery({ loadedPages: 1, hasNextPage: true, isError: true });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(1);
    });

    it('waits for the first show-all page before it fetches the next one', () => {
      mockInfiniteQuery({ hasNextPage: true, isPreviousData: true });
      const { rerender } = renderHook(() => useUserActionsPagination(showAllParams));
      expect(fetchNextPage).not.toHaveBeenCalled();

      mockInfiniteQuery({ hasNextPage: true });
      rerender();
      expect(fetchNextPage).toHaveBeenCalledTimes(1);
    });

    it('does not fetch the next page by itself without showAll', () => {
      mockInfiniteQuery({ hasNextPage: true });

      renderHook(() => useUserActionsPagination(defaultParams));

      expect(fetchNextPage).not.toHaveBeenCalled();
    });
  });
});
