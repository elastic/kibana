/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { createThreadSummary } from '../../components/conversations/timeline/items/thread_created_event.factory';
import { queryKeys } from '../../query_keys';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useIsThreadsEnabled } from './use_is_threads_enabled';
import { useThreadSummaries } from './use_thread_summaries';

jest.mock('../use_agent_builder_service', () => ({ useAgentBuilderServices: jest.fn() }));
jest.mock('./use_is_threads_enabled', () => ({ useIsThreadsEnabled: jest.fn() }));

const listThreads = jest.fn();

const setState = ({ isThreadsEnabled = true }: { isThreadsEnabled?: boolean } = {}) => {
  jest.mocked(useIsThreadsEnabled).mockReturnValue(isThreadsEnabled);
  jest.mocked(useAgentBuilderServices).mockReturnValue({
    conversationsService: { listThreads },
  } as never);
};

describe('useThreadSummaries', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    setState();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('indexes returned thread summaries by id', async () => {
    const first = createThreadSummary({ id: 'thread-1', title: 'First thread' });
    const second = createThreadSummary({ id: 'thread-2', title: 'Second thread' });
    listThreads.mockResolvedValue({ results: [first, second] });

    const { result } = renderHook(() => useThreadSummaries({ parentConversationId: 'parent-1' }), {
      wrapper,
    });

    expect(result.current.isLoading).toBe(true);

    await waitFor(() => expect(result.current.summariesById).toBeDefined());

    expect(listThreads).toHaveBeenCalledWith({ parentConversationId: 'parent-1' });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.summariesById?.get('thread-1')).toEqual(first);
    expect(result.current.summariesById?.get('thread-2')).toEqual(second);
  });

  it.each([
    ['threads are disabled', { isThreadsEnabled: false }, { parentConversationId: 'parent-1' }],
    ['disabled by caller', {}, { parentConversationId: 'parent-1', enabled: false }],
    ['no parent id is set', {}, { parentConversationId: undefined }],
  ])('does not fetch or report loading when %s', (_, flags, params) => {
    setState(flags);

    const { result } = renderHook(() => useThreadSummaries(params), { wrapper });

    expect(listThreads).not.toHaveBeenCalled();
    expect(result.current).toEqual({
      summariesById: undefined,
      isLoading: false,
    });
  });

  it('does not poll for a private conversation once threads have titles or are empty', async () => {
    jest.useFakeTimers();
    const titled = createThreadSummary({ id: 'thread-1', title: 'Generated title' });
    const empty = createThreadSummary({
      id: 'thread-2',
      title: '',
      message_count: 0,
      participant_count: 0,
    });
    listThreads.mockResolvedValue({ results: [titled, empty] });

    const { result } = renderHook(() => useThreadSummaries({ parentConversationId: 'parent-1' }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(titled));
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(listThreads).toHaveBeenCalledTimes(1);
  });

  it('polls every 5 seconds while a recent thread with messages awaits a title, then stops', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T12:00:00.000Z'));
    const untitled = createThreadSummary({
      id: 'thread-1',
      title: '   ',
      message_count: 1,
      updated_at: '2026-12-08T11:59:30.000Z',
    });
    const titled = createThreadSummary({
      id: 'thread-1',
      title: 'Generated title',
      message_count: 2,
      updated_at: '2026-12-08T12:00:05.000Z',
    });
    listThreads.mockResolvedValueOnce({ results: [untitled] }).mockResolvedValue({
      results: [titled],
    });

    const { result } = renderHook(() => useThreadSummaries({ parentConversationId: 'parent-1' }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(untitled));
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(titled));
    expect(listThreads).toHaveBeenCalledTimes(2);

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(listThreads).toHaveBeenCalledTimes(2);
  });

  it('stops polling for a missing title once the poll window expires', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T12:00:00.000Z'));
    const untitled = createThreadSummary({
      id: 'thread-1',
      title: '',
      message_count: 1,
      updated_at: '2026-12-08T11:55:08.000Z',
    });
    listThreads.mockResolvedValue({ results: [untitled] });

    const { result } = renderHook(() => useThreadSummaries({ parentConversationId: 'parent-1' }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(untitled));
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await waitFor(() => expect(listThreads).toHaveBeenCalledTimes(2));

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await waitFor(() => expect(listThreads).toHaveBeenCalledTimes(3));

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    expect(listThreads).toHaveBeenCalledTimes(3);
  });

  it('does not poll for a missing title when the thread is already older than the poll window', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T12:00:00.000Z'));
    const staleUntitled = createThreadSummary({
      id: 'thread-1',
      title: '',
      message_count: 1,
      updated_at: '2026-12-08T11:55:00.000Z',
    });
    listThreads.mockResolvedValue({ results: [staleUntitled] });

    const { result } = renderHook(() => useThreadSummaries({ parentConversationId: 'parent-1' }), {
      wrapper,
    });

    await waitFor(() =>
      expect(result.current.summariesById?.get('thread-1')).toEqual(staleUntitled)
    );
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(listThreads).toHaveBeenCalledTimes(1);
  });

  it('polls every 5 seconds for a shared conversation even when threads have titles', async () => {
    jest.useFakeTimers();
    const initial = createThreadSummary({ id: 'thread-1', title: 'Existing title' });
    const updated = createThreadSummary({
      id: 'thread-1',
      title: 'Existing title',
      message_count: 12,
    });
    listThreads.mockResolvedValueOnce({ results: [initial] }).mockResolvedValue({
      results: [updated],
    });

    const { result } = renderHook(
      () =>
        useThreadSummaries({
          parentConversationId: 'parent-1',
          isSharedConversation: true,
        }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(initial));
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });

    await waitFor(() => expect(result.current.summariesById?.get('thread-1')).toEqual(updated));
    expect(listThreads).toHaveBeenCalledTimes(2);
  });

  it.each([403, 404])('stops retrying and stops polling on %s', async (status) => {
    jest.useFakeTimers();
    listThreads.mockRejectedValue({ response: { status } });

    renderHook(
      () =>
        useThreadSummaries({
          parentConversationId: 'parent-1',
          isSharedConversation: true,
        }),
      { wrapper }
    );

    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.conversations.threads('parent-1'))?.status).toBe(
        'error'
      )
    );
    expect(listThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });

    expect(listThreads).toHaveBeenCalledTimes(1);
  });
});
