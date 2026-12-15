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
import { getReviewItemOutcome, resolveReviewItem } from '../api/review_items';
import { contextEngineQueryKeys } from './query_keys';
import { useResolveReviewItem } from './use_resolve_review_item';

jest.mock('../api/review_items', () => ({
  resolveReviewItem: jest.fn(),
  getReviewItemOutcome: jest.fn(),
}));

const pick = { reviewItemId: 'p-1', keepId: 'f-old' };

describe('useResolveReviewItem', () => {
  const setup = () => {
    const core = coreMock.createStart();
    const queryClient = new QueryClient();
    jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useResolveReviewItem('support'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });
    return { result, queryClient, toasts: core.notifications.toasts };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    jest.mocked(resolveReviewItem).mockResolvedValue({ id: 'p-2' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the picked fact and waits until the change is applied', async () => {
    jest
      .mocked(getReviewItemOutcome)
      .mockResolvedValueOnce({ outcome: 'resolving' })
      .mockResolvedValueOnce({ outcome: 'resolved' });
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(result.current.resolving).toEqual(pick));
    await act(() => jest.advanceTimersByTimeAsync(2000));

    await waitFor(() => expect(result.current.resolving).toBeUndefined());
    expect(resolveReviewItem).toHaveBeenCalledWith(expect.anything(), {
      aiIndexId: 'support',
      ...pick,
    });
    expect(getReviewItemOutcome).toHaveBeenLastCalledWith(expect.anything(), {
      aiIndexId: 'support',
      reviewItemId: 'p-2',
    });
    expect(toasts.addSuccess).toHaveBeenCalledWith('Review item resolved');
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems('support'),
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.listKiPrefix('support'),
    });
  });

  it('says why the change was not applied', async () => {
    jest
      .mocked(getReviewItemOutcome)
      .mockResolvedValue({ outcome: 'failed', error: 'one of its items changed' });
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));
    await act(() => jest.advanceTimersByTimeAsync(1000));

    await waitFor(() =>
      expect(toasts.addDanger).toHaveBeenCalledWith({
        title: 'The change was not applied',
        text: 'one of its items changed',
      })
    );
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems('support'),
    });
  });

  it('stops waiting for a change that takes long', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolving' });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));
    await act(() => jest.advanceTimersByTimeAsync(30_000));

    await waitFor(() =>
      expect(toasts.addInfo).toHaveBeenCalledWith('The change is still being applied')
    );
    expect(getReviewItemOutcome).toHaveBeenCalledTimes(30);
  });

  it('shows why a pick was refused', async () => {
    jest
      .mocked(resolveReviewItem)
      .mockRejectedValue({ body: { message: 'Missing privilege manage_proposals' } });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));

    await waitFor(() =>
      expect(toasts.addDanger).toHaveBeenCalledWith({
        title: 'Could not resolve the review item',
        text: 'Missing privilege manage_proposals',
      })
    );
    expect(getReviewItemOutcome).not.toHaveBeenCalled();
  });
});
