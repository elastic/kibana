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

const addInfo = jest.fn();

const statusPolls = () => fetch.mock.calls.filter(([endpoint]) => endpoint.startsWith('GET'));

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), {
    name: 'HttpFetchError',
    request: {},
    response: { status },
  });
const notFound = httpError(404);
const conflict = httpError(409);

/** Renders the hook after the page found no purge to pick up, then forgets that first probe. */
const renderPurge = async () => {
  fetch.mockRejectedValueOnce(notFound);
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(() => usePurgeKnowledge(), { wrapper });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  fetch.mockClear();
  return rendered;
};

/** The purge never finishes on its own: every status poll says it is still running. */
const neverFinishes = () => fetch.mockResolvedValue({ status: 'running' });

describe('usePurgeKnowledge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetch.mockReset();
    jest.useFakeTimers();
    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addDanger, addSuccess, addWarning, addInfo } },
        nightshiftInvestigations: { investigationsClient: { fetch } },
      },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('stops polling and shows no error when the page closes mid-purge', async () => {
    neverFinishes();
    const { result, unmount } = await renderPurge();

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
    const { result } = await renderPurge();

    act(() => result.current.mutate({ since: SINCE }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    act(() => result.current.mutate({ since: SINCE }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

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
    const { result } = await renderPurge();

    answerStatusWith({ status: 'completed', result: RESULT });
    act(() => result.current.mutate({ since: SINCE }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(addSuccess).toHaveBeenCalledTimes(1));
    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Purged everything learned since the cutoff' })
    );
    expect(addDanger).not.toHaveBeenCalled();

    answerStatusWith({ status: 'failed', error: 'boom' });
    act(() => result.current.mutate({ since: SINCE }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() => expect(addDanger).toHaveBeenCalledTimes(1));
    expect(addDanger).toHaveBeenCalledWith(expect.objectContaining({ text: 'boom' }));
  });

  it('follows a purge that is already running when the page opens', async () => {
    // The probe on mount and the attach both see it running, then it finishes.
    fetch
      .mockResolvedValueOnce({ status: 'running' })
      .mockResolvedValueOnce({ status: 'running' })
      .mockResolvedValue({ status: 'completed', result: { ...RESULT, since: 'elsewhere' } });
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    renderHook(() => usePurgeKnowledge(), { wrapper });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2000);
    });

    // Its cutoff is unknown here, so the result is the one being followed whatever its cutoff.
    await waitFor(() => expect(addSuccess).toHaveBeenCalledTimes(1));
    expect(fetch.mock.calls.every(([endpoint]) => endpoint.startsWith('GET'))).toBe(true);
    expect(addDanger).not.toHaveBeenCalled();
  });

  it('follows the running purge, with an info toast, when starting one hits a conflict', async () => {
    const { result } = await renderPurge();
    fetch.mockImplementation(async (endpoint: string) => {
      if (endpoint.startsWith('POST')) throw conflict;
      return { status: 'completed', result: { ...RESULT, since: 'elsewhere' } };
    });

    act(() => result.current.mutate({ since: SINCE }));

    await waitFor(() => expect(addSuccess).toHaveBeenCalledTimes(1));
    // The finished purge has another cutoff, so the toast must not claim this one.
    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The purge that was already running finished' })
    );
    expect(addInfo).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'A purge is already running' })
    );
    expect(addDanger).not.toHaveBeenCalled();
  });
});
