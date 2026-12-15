/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, waitFor, renderHook } from '@testing-library/react';
import { focusManager } from '@kbn/react-query';

import { useInfiniteFindCaseUserActions } from './use_infinite_find_case_user_actions';
import type { CaseUserActionTypeWithAll } from '../../common/ui/types';
import { basicCase, findCaseUserActionsResponse } from './mock';
import * as api from './api';
import { useToasts } from '../common/lib/kibana';
import { TestProviders } from '../common/mock';

jest.mock('./api');
jest.mock('../common/lib/kibana');

const initialData = {
  data: undefined,
  isError: false,
  isLoading: true,
};

// Failing: See https://github.com/elastic/kibana/issues/207390
describe('UseInfiniteFindCaseUserActions', () => {
  const filterActionType: CaseUserActionTypeWithAll = 'all';
  const sortOrder: 'asc' | 'desc' = 'asc';
  const params = {
    type: filterActionType,
    sortOrder,
    perPage: 10,
  };
  const isEnabled = true;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns proper state on findCaseUserActions', async () => {
    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled),
      { wrapper: TestProviders }
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current).toEqual(
      expect.objectContaining({
        ...initialData,
        data: {
          pages: [
            {
              latestAttachments: [],
              userActions: [...findCaseUserActionsResponse.userActions],
              total: 30,
              perPage: 10,
              page: 1,
            },
          ],
          pageParams: [undefined],
        },
        isError: false,
        isLoading: false,
        isFetching: false,
      })
    );
  });

  it('calls the API with correct parameters', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(initialData);

    renderHook(
      () =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          {
            type: 'user',
            sortOrder: 'desc',
            perPage: 5,
          },
          isEnabled
        ),
      { wrapper: TestProviders }
    );

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        basicCase.id,
        { type: 'user', sortOrder: 'desc', page: 1, perPage: 5 },
        expect.any(AbortSignal)
      )
    );
  });

  it('calls the API with search and authors parameters', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(initialData);

    renderHook(
      () =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          {
            type: 'user',
            sortOrder: 'desc',
            perPage: 5,
            search: 'hello world',
            authors: ['elastic', 'other'],
          },
          isEnabled
        ),
      { wrapper: TestProviders }
    );

    await waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        basicCase.id,
        {
          type: 'user',
          sortOrder: 'desc',
          page: 1,
          perPage: 5,
          search: 'hello world',
          authors: ['elastic', 'other'],
        },
        expect.any(AbortSignal)
      )
    );
  });

  it('does not call API when not enabled', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(initialData);

    renderHook(
      () =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          {
            type: 'user',
            sortOrder: 'desc',
            perPage: 5,
          },
          false
        ),
      { wrapper: TestProviders }
    );

    expect(spy).not.toHaveBeenCalled();
  });

  it('shows a toast error when the API returns an error', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(new Error("C'est la vie"));

    const addError = jest.fn();
    (useToasts as jest.Mock).mockReturnValue({ addError });

    renderHook(() => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled), {
      wrapper: TestProviders,
    });

    await waitFor(() => {
      expect(addError).toHaveBeenCalled();
    });

    spy.mockRestore();
  });

  it('fetches next page with correct params', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions');

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled),
      { wrapper: TestProviders }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.pages).toStrictEqual([findCaseUserActionsResponse]);

    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        basicCase.id,
        { type: 'all', sortOrder, page: 2, perPage: 10 },
        expect.any(AbortSignal)
      );
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
  });

  it('fetches through the last page as well when a search term is active', async () => {
    // Unlike the default (unfiltered) flow -- where the infinite query stops
    // one page short and a separate `useFindCaseUserActions` call fetches the
    // last page -- `shouldFetchAllPages` should make the infinite query keep
    // going all the way to the actual last page when `search`/`authors` is set.
    const spy = jest
      .spyOn(api, 'findCaseUserActions')
      .mockImplementation(async (_caseId, requestParams) => ({
        ...findCaseUserActionsResponse,
        page: requestParams.page,
      }));

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, { ...params, search: 'foo' }, isEnabled),
      { wrapper: TestProviders }
    );

    // total: 30, perPage: 10 => 3 total pages
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    // With search active, page 2 isn't treated as the last fetchable page.
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));

    expect(spy).toHaveBeenCalledWith(
      basicCase.id,
      expect.objectContaining({ page: 3, search: 'foo' }),
      expect.any(AbortSignal)
    );
    expect(result.current.hasNextPage).toBe(false);
  });

  it('fetches through the last page as well when an authors filter is active', async () => {
    const spy = jest
      .spyOn(api, 'findCaseUserActions')
      .mockImplementation(async (_caseId, requestParams) => ({
        ...findCaseUserActionsResponse,
        page: requestParams.page,
      }));

    const { result } = renderHook(
      () =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          { ...params, authors: ['elastic'] },
          isEnabled
        ),
      { wrapper: TestProviders }
    );

    // total: 30, perPage: 10 => 3 total pages
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    // With an authors filter active, page 2 isn't treated as the last fetchable page.
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));

    expect(spy).toHaveBeenCalledWith(
      basicCase.id,
      expect.objectContaining({ page: 3, authors: ['elastic'] }),
      expect.any(AbortSignal)
    );
    expect(result.current.hasNextPage).toBe(false);
  });

  it('decides the last page from the first page total, not a later one', async () => {
    jest.spyOn(api, 'findCaseUserActions').mockImplementation(async (_caseId, requestParams) => ({
      ...findCaseUserActionsResponse,
      page: requestParams.page,
      // Activities added between fetches grow the total on later pages.
      total: requestParams.page === 1 ? 30 : 45,
    }));

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled),
      { wrapper: TestProviders }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));

    // total 30 / perPage 10 => page 3 is the separately fetched last page, so page 2 is the end.
    expect(result.current.hasNextPage).toBe(false);
  });

  it('fetches through the last page as well when showAll is set', async () => {
    const spy = jest
      .spyOn(api, 'findCaseUserActions')
      .mockImplementation(async (_caseId, requestParams) => ({
        ...findCaseUserActionsResponse,
        total: 250,
        perPage: requestParams.perPage,
        page: requestParams.page,
      }));

    const { result } = renderHook(
      () =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          { ...params, perPage: 100, showAll: true },
          isEnabled
        ),
      { wrapper: TestProviders }
    );

    // total: 250, perPage: 100 => 3 total pages
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    // With showAll, page 2 isn't treated as the last fetchable page.
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));

    expect(spy).toHaveBeenCalledWith(
      basicCase.id,
      expect.objectContaining({ page: 3, perPage: 100 }),
      expect.any(AbortSignal)
    );
    expect(result.current.hasNextPage).toBe(false);
  });

  describe('switching to show all', () => {
    type QueryParams = Parameters<typeof useInfiniteFindCaseUserActions>[1];
    const pagedParams: QueryParams = params;
    const showAllParams: QueryParams = { ...params, perPage: 100, showAll: true };

    // Answers page-size-10 requests at once and holds every other request until `release` runs.
    const mockHeldShowAllResponse = () => {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      jest.spyOn(api, 'findCaseUserActions').mockImplementation(async (_caseId, requestParams) => {
        if (requestParams.perPage !== 10) {
          await held;
        }
        return {
          ...findCaseUserActionsResponse,
          total: 30,
          perPage: requestParams.perPage,
          page: requestParams.page,
        };
      });
      return () => release();
    };

    const renderAndLoad = async () => {
      const { result, rerender } = renderHook(
        ({ queryParams }) => useInfiniteFindCaseUserActions(basicCase.id, queryParams, isEnabled),
        { wrapper: TestProviders, initialProps: { queryParams: pagedParams } }
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      return { result, rerender };
    };

    it('keeps the rows on screen until the first show-all page arrives', async () => {
      const release = mockHeldShowAllResponse();
      const { result, rerender } = await renderAndLoad();

      rerender({ queryParams: showAllParams });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.isPreviousData).toBe(true);
      expect(result.current.data?.pages[0].perPage).toBe(10);

      release();
      await waitFor(() => expect(result.current.isPreviousData).toBe(false));
      expect(result.current.data?.pages[0].perPage).toBe(100);
    });

    it('does not keep the rows when a filter changes too', async () => {
      mockHeldShowAllResponse();
      const { result, rerender } = await renderAndLoad();

      rerender({ queryParams: { ...showAllParams, search: 'foo' } });

      expect(result.current.isLoading).toBe(true);
      expect(result.current.data).toBeUndefined();
    });
  });

  describe('returning to the browser tab', () => {
    const returnToTab = () =>
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });

    afterEach(() => {
      focusManager.setFocused(undefined);
    });

    it.each([
      ['refetches the paged feed', params, 2],
      [
        'does not refetch the whole feed with show all',
        { ...params, perPage: 100, showAll: true },
        1,
      ],
      ['does not refetch the whole feed with a search', { ...params, search: 'foo' }, 1],
    ])('%s', async (_, queryParams, expectedCalls) => {
      const spy = jest
        .spyOn(api, 'findCaseUserActions')
        .mockImplementation(async (_caseId, requestParams) => ({
          ...findCaseUserActionsResponse,
          total: 30,
          perPage: requestParams.perPage,
          page: requestParams.page,
        }));
      const { result } = renderHook(
        () => useInfiniteFindCaseUserActions(basicCase.id, queryParams, isEnabled),
        { wrapper: TestProviders }
      );
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(spy).toHaveBeenCalledTimes(1);

      returnToTab();

      await waitFor(() => expect(spy).toHaveBeenCalledTimes(expectedCalls));
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(spy).toHaveBeenCalledTimes(expectedCalls);
    });
  });

  it('returns hasNextPage correctly', async () => {
    jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(initialData);

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled),
      { wrapper: TestProviders }
    );

    expect(result.current.hasNextPage).toBe(undefined);
  });
});
