/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import type { ReviewItemHttp } from '../../../common/http_api/review_items';
import { listReviewItems } from '../api/review_items';
import { useReviewItems } from './use_review_items';

jest.mock('../api/review_items', () => ({ listReviewItems: jest.fn() }));

const reviewItem = (status: ReviewItemHttp['status']): ReviewItemHttp => ({
  id: 'p-1',
  kind: 'changed',
  reason: 'The value changed',
  status,
  suggested_id: 'f-new',
  items: [],
});

describe('useReviewItems', () => {
  const setup = (enabled = true) => {
    const core = coreMock.createStart();
    const queryClient = new QueryClient();
    return renderHook(() => useReviewItems('support', { enabled }), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads the list again while a review item is being applied, and stops once none is', async () => {
    jest
      .mocked(listReviewItems)
      .mockResolvedValueOnce({ items: [reviewItem('resolving')], total: 1 })
      .mockResolvedValue({ items: [], total: 0 });
    const { result } = setup();

    await waitFor(() => expect(result.current.items).toEqual([reviewItem('resolving')]));
    await act(() => jest.advanceTimersByTimeAsync(2000));

    await waitFor(() => expect(result.current).toMatchObject({ items: [], total: 0 }));
    expect(listReviewItems).toHaveBeenCalledTimes(2);

    await act(() => jest.advanceTimersByTimeAsync(10_000));
    expect(listReviewItems).toHaveBeenCalledTimes(2);
  });

  it('reads the list once while every review item waits for a person', async () => {
    jest.mocked(listReviewItems).mockResolvedValue({ items: [reviewItem('pending')], total: 1 });
    const { result } = setup();

    await waitFor(() => expect(result.current.total).toBe(1));
    await act(() => jest.advanceTimersByTimeAsync(10_000));

    expect(listReviewItems).toHaveBeenCalledTimes(1);
  });

  it('reads nothing while it is turned off', async () => {
    const { result } = setup(false);

    await act(() => jest.advanceTimersByTimeAsync(2000));

    expect(listReviewItems).not.toHaveBeenCalled();
    expect(result.current).toEqual({ items: [], total: 0, isLoading: false, error: undefined });
  });
});
