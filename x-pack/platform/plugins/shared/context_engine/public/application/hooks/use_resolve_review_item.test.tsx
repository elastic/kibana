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
import type { ResolveReviewItemResponse } from '../../../common/http_api/review_items';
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
    const { result, unmount } = renderHook(() => useResolveReviewItem('support'), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
        </QueryClientProvider>
      ),
    });
    return { result, unmount, queryClient, toasts: core.notifications.toasts };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    jest.mocked(resolveReviewItem).mockResolvedValue({ id: 'p-2' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the picked fact and says when the change is applied', async () => {
    jest
      .mocked(getReviewItemOutcome)
      .mockResolvedValueOnce({ outcome: 'resolving' })
      .mockResolvedValueOnce({ outcome: 'resolved' });
    let finishSending: (response: ResolveReviewItemResponse) => void = () => {};
    jest.mocked(resolveReviewItem).mockReturnValue(
      new Promise((resolve) => {
        finishSending = resolve;
      })
    );
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(result.current.sending).toEqual([pick]));
    await act(async () => finishSending({ id: 'p-2' }));
    await waitFor(() => expect(result.current.sending).toEqual([]));

    expect(resolveReviewItem).toHaveBeenCalledWith(expect.anything(), {
      aiIndexId: 'support',
      ...pick,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems('support'),
    });
    await waitFor(() => expect(getReviewItemOutcome).toHaveBeenCalledTimes(1));
    expect(getReviewItemOutcome).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ aiIndexId: 'support', reviewItemId: 'p-2' })
    );
    expect(toasts.addSuccess).not.toHaveBeenCalled();

    await act(() => jest.advanceTimersByTimeAsync(1000));

    await waitFor(() => expect(toasts.addSuccess).toHaveBeenCalledWith('Review item resolved'));
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.listKiPrefix('support'),
    });

    await act(() => jest.advanceTimersByTimeAsync(5000));
    expect(getReviewItemOutcome).toHaveBeenCalledTimes(2);
  });

  it('says why the change was not applied', async () => {
    jest
      .mocked(getReviewItemOutcome)
      .mockResolvedValue({ outcome: 'failed', error: 'one of its items changed' });
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));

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

  it('keeps waiting while the approval is not recorded yet', async () => {
    jest
      .mocked(getReviewItemOutcome)
      .mockResolvedValueOnce({ outcome: 'pending' })
      .mockResolvedValueOnce({ outcome: 'resolved' });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(getReviewItemOutcome).toHaveBeenCalledTimes(1));
    expect(toasts.addDanger).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(1000));

    await waitFor(() => expect(toasts.addSuccess).toHaveBeenCalledWith('Review item resolved'));
    expect(toasts.addDanger).not.toHaveBeenCalled();
  });

  it('says the change was not applied when the review item still waits after the wait', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'pending' });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(getReviewItemOutcome).toHaveBeenCalledTimes(1));
    await act(() => jest.advanceTimersByTimeAsync(30_000));

    await waitFor(() =>
      expect(toasts.addDanger).toHaveBeenCalledWith({ title: 'The change was not applied' })
    );
  });

  it('says when the review item was closed in the meantime, without calling it a failure', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'closed' });
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));

    await waitFor(() =>
      expect(toasts.addInfo).toHaveBeenCalledWith(
        'The review item was closed before the change was applied'
      )
    );
    expect(toasts.addDanger).not.toHaveBeenCalled();
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems('support'),
    });
  });

  it('says when it could not read how the change ended, and stops following it', async () => {
    jest.mocked(getReviewItemOutcome).mockRejectedValue({ body: { message: 'Not Found' } });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));

    await waitFor(() =>
      expect(toasts.addDanger).toHaveBeenCalledWith({
        title: 'Could not read how the change ended',
        text: 'Not Found',
      })
    );
    await act(() => jest.advanceTimersByTimeAsync(5000));
    expect(getReviewItemOutcome).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for a change that takes long', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolving' });
    const { result, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(getReviewItemOutcome).toHaveBeenCalledTimes(1));
    await act(() => jest.advanceTimersByTimeAsync(30_000));

    await waitFor(() =>
      expect(toasts.addInfo).toHaveBeenCalledWith('The change is still being applied')
    );
    const polls = jest.mocked(getReviewItemOutcome).mock.calls.length;

    await act(() => jest.advanceTimersByTimeAsync(5000));
    expect(getReviewItemOutcome).toHaveBeenCalledTimes(polls);
  });

  it('stops following the change once the caller is gone', async () => {
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolving' });
    const { result, unmount, toasts } = setup();

    act(() => result.current.resolve(pick));
    await waitFor(() => expect(getReviewItemOutcome).toHaveBeenCalledTimes(1));
    unmount();
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolved' });
    await act(() => jest.advanceTimersByTimeAsync(5000));

    expect(getReviewItemOutcome).toHaveBeenCalledTimes(1);
    expect(toasts.addSuccess).not.toHaveBeenCalled();
  });

  it('follows two picks at once', async () => {
    jest
      .mocked(resolveReviewItem)
      .mockImplementation(async (_, { reviewItemId }) => ({ id: reviewItemId }));
    jest.mocked(getReviewItemOutcome).mockResolvedValue({ outcome: 'resolved' });
    const { result, toasts } = setup();

    act(() => {
      result.current.resolve(pick);
      result.current.resolve({ reviewItemId: 'p-9', keepId: 'f-3' });
    });

    await waitFor(() => expect(toasts.addSuccess).toHaveBeenCalledTimes(2));
    expect(result.current.sending).toEqual([]);
  });

  it('shows why a pick was refused', async () => {
    jest
      .mocked(resolveReviewItem)
      .mockRejectedValue({ body: { message: 'Missing privilege manage_proposals' } });
    const { result, queryClient, toasts } = setup();

    act(() => result.current.resolve(pick));

    await waitFor(() =>
      expect(toasts.addDanger).toHaveBeenCalledWith({
        title: 'Could not resolve the review item',
        text: 'Missing privilege manage_proposals',
      })
    );
    expect(getReviewItemOutcome).not.toHaveBeenCalled();
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: contextEngineQueryKeys.aiIndex.reviewItems('support'),
    });
    expect(result.current.sending).toEqual([]);
  });
});
