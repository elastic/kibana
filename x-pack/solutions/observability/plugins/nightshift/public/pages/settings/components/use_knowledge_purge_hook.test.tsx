/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type {
  KnowledgePurgeResult,
  KnowledgePurgeStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { usePurgeKnowledge } from './use_knowledge_purge';

jest.mock('../../../hooks/use_kibana');

const mockUseKibana = useKibana as jest.Mock;
const fetch = jest.fn();
const addDanger = jest.fn();
const addSuccess = jest.fn();
const addWarning = jest.fn();

const RESULT: KnowledgePurgeResult = {
  since: '2026-01-10T00:00:00.000Z',
  deleted: { memory_pages: 1, wiki_pages: 0, decision_trees: 0, investigations: 0 },
  failures: [],
};
const SINCE = '2026-01-10T00:00:00.000Z';

const renderPurge = () => {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePurgeKnowledge(), { wrapper });
};

/** The purge never finishes on its own: every status poll says it is still running. */
const neverFinishes = () => fetch.mockResolvedValue({ status: 'running' });

describe('usePurgeKnowledge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addDanger, addSuccess, addWarning } },
        nightshiftInvestigations: { investigationsClient: { fetch } },
      },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('stops polling and shows no error when the page closes mid-purge', async () => {
    neverFinishes();
    const { result, unmount } = renderPurge();

    act(() => result.current.mutate({ since: SINCE }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    const callsBeforeUnmount = fetch.mock.calls.length;

    unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });

    // At most the poll already in flight completes; the loop does not continue.
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(callsBeforeUnmount + 1);
    expect(addDanger).not.toHaveBeenCalled();
  });

  it('stops following the first purge when a second one starts, without an error toast', async () => {
    neverFinishes();
    const { result } = renderPurge();

    act(() => result.current.mutate({ since: SINCE }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    act(() => result.current.mutate({ since: SINCE }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    const statusPolls = () => fetch.mock.calls.filter(([endpoint]) => endpoint.startsWith('GET'));
    // Each poll interval, only the second purge's follower asks for the status.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(statusPolls()).toHaveLength(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    expect(statusPolls()).toHaveLength(2);
    expect(addDanger).not.toHaveBeenCalled();
  });

  it('toasts the result of a completed purge and the reason of a failed one', async () => {
    const answerStatusWith = (status: KnowledgePurgeStatus) =>
      fetch.mockImplementation(async (endpoint: string) =>
        endpoint.startsWith('POST') ? { status: 'running' } : status
      );
    const { result } = renderPurge();

    answerStatusWith({ status: 'completed', result: RESULT });
    act(() => result.current.mutate({ since: SINCE }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(addSuccess).toHaveBeenCalledTimes(1));
    expect(addDanger).not.toHaveBeenCalled();

    answerStatusWith({ status: 'failed', error: 'boom' });
    act(() => result.current.mutate({ since: SINCE }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(addDanger).toHaveBeenCalledTimes(1));
    expect(addDanger).toHaveBeenCalledWith(expect.objectContaining({ text: 'boom' }));
  });
});
