/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, waitFor, renderHook } from '@testing-library/react';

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

  it('fetches through the last page as well when showAll is on', async () => {
    jest.spyOn(api, 'findCaseUserActions').mockImplementation(async (_caseId, requestParams) => ({
      ...findCaseUserActionsResponse,
      page: requestParams.page,
    }));

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled, true),
      { wrapper: TestProviders }
    );

    // total: 30, perPage: 10 => 3 total pages
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(true);

    act(() => {
      result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('keeps showing the loaded pages while the whole feed starts loading', async () => {
    const spy = jest.spyOn(api, 'findCaseUserActions');
    const { result, rerender } = renderHook(
      ({ perPage, fetchAllPages }) =>
        useInfiniteFindCaseUserActions(
          basicCase.id,
          { ...params, perPage },
          isEnabled,
          fetchAllPages
        ),
      { wrapper: TestProviders, initialProps: { perPage: 10, fetchAllPages: false } }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    let resolveFullFeed: () => void = () => {};
    spy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFullFeed = () => resolve({ ...findCaseUserActionsResponse, perPage: 100 });
        })
    );

    rerender({ perPage: 100, fetchAllPages: true });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isPreviousData).toBe(true);
    expect(result.current.data?.pages).toHaveLength(1);

    act(() => resolveFullFeed());
    await waitFor(() => expect(result.current.isPreviousData).toBe(false));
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

  it('returns hasNextPage correctly', async () => {
    jest.spyOn(api, 'findCaseUserActions').mockRejectedValue(initialData);

    const { result } = renderHook(
      () => useInfiniteFindCaseUserActions(basicCase.id, params, isEnabled),
      { wrapper: TestProviders }
    );

    expect(result.current.hasNextPage).toBe(undefined);
  });
});
