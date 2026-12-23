/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager, useQuery } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import {
  RETRY_WAIT_MS,
  getSettlingPollInterval,
  isDecisionShown,
  isInFlux,
  retryOnTransientError,
  useConversationProposals,
  usePendingProposals,
  useProposal,
  useApproveProposal,
  useDismissProposal,
  useIsApprovingProposal,
  useIsDecliningProposal,
  useReopenProposal,
  useSettleDeclinedProposal,
  CONVERSATION_POLL_INTERVAL_MS,
} from './use_proposals_api';
import {
  PROPOSALS_INTERNAL_URL,
  PROPOSALS_API_VERSION,
  MAX_PROPOSALS_PAGE_SIZE,
  PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS,
  PROPOSAL_FAST_SETTLING_WINDOW_MS,
  PROPOSAL_SETTLING_POLL_INTERVAL_MS,
} from '@kbn/proposals-common';
import { queryKeys } from '../query_keys';
import { inFlightDecisions } from './in_flight_decisions';
import { proposalDecisionSignal } from './proposal_decision_signal';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

// Short poll intervals keep the polling tests that use real timers fast.
jest.mock('@kbn/proposals-common', () => ({
  ...jest.requireActual('@kbn/proposals-common'),
  PROPOSAL_SETTLING_POLL_INTERVAL_MS: 50,
  PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS: 10,
}));

const useKibanaMock = useKibana as jest.MockedFunction<typeof useKibana>;

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    logger: { log: () => null, warn: () => null, error: () => null },
  });
  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
  return { Wrapper, queryClient };
};

const makeHttp = () => ({
  get: jest.fn(),
  post: jest.fn(),
});

const makeHttpFetchError = (status: number): IHttpFetchError => {
  const err = Object.assign(new Error(`HTTP ${status}`), {
    request: {} as Request,
    response: { status } as Response,
  });
  return err as unknown as IHttpFetchError;
};

const RELEASED_AT = '2026-01-01T00:00:00.000Z';

afterEach(() => inFlightDecisions.reset());

describe('retryOnTransientError', () => {
  it('retries non-HTTP errors (e.g. network failure)', () => {
    expect(retryOnTransientError(0, new Error('Network error'))).toBe(true);
  });

  it('retries 5xx responses', () => {
    expect(retryOnTransientError(0, makeHttpFetchError(500))).toBe(true);
    expect(retryOnTransientError(0, makeHttpFetchError(503))).toBe(true);
  });

  it('does not retry 4xx responses', () => {
    expect(retryOnTransientError(0, makeHttpFetchError(400))).toBe(false);
    expect(retryOnTransientError(0, makeHttpFetchError(404))).toBe(false);
    expect(retryOnTransientError(0, makeHttpFetchError(409))).toBe(false);
  });

  it('does not retry 501 (feature unavailable on this deployment)', () => {
    expect(retryOnTransientError(0, makeHttpFetchError(501))).toBe(false);
  });

  it('stops retrying after 3 failures', () => {
    expect(retryOnTransientError(3, new Error('Network error'))).toBe(false);
    expect(retryOnTransientError(3, makeHttpFetchError(500))).toBe(false);
  });

  it('still retries on the third attempt (failureCount === 2)', () => {
    expect(retryOnTransientError(2, new Error('Network error'))).toBe(true);
  });
});

describe('usePendingProposals', () => {
  it('calls GET on the proposals URL filtered to proposals a human can still act on', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ proposals: [], total: 0 });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => usePendingProposals(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(PROPOSALS_INTERNAL_URL, {
      version: PROPOSALS_API_VERSION,
      // `excludeSuperseded` drops the earlier attempts of a retried proposal,
      // so a chain of failures appears once rather than once per attempt.
      query: { status: 'pending', excludeExpired: true, excludeSuperseded: true },
    });
  });

  it('includes conversationId in the query when provided', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ proposals: [], total: 0 });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => usePendingProposals('conv-42'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(PROPOSALS_INTERNAL_URL, {
      version: PROPOSALS_API_VERSION,
      query: {
        status: 'pending',
        excludeExpired: true,
        excludeSuperseded: true,
        conversationId: 'conv-42',
      },
    });
  });

  it('returns the data from the API', async () => {
    const http = makeHttp();
    const mockResponse = {
      proposals: [{ id: 'p-1', status: 'pending' }],
      total: 1,
    };
    http.get.mockResolvedValue(mockResponse);
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => usePendingProposals(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(mockResponse);
  });
});

describe('isInFlux', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is true while an approved action runs', () => {
    expect(isInFlux({ id: 'run-1', decision: 'approved', status: 'executing' })).toBe(true);
  });

  it('is true for a failed action with no new action (retry) yet, until the wait is over', () => {
    const failed = { id: 'fail-1', decision: 'approved', status: 'failed' } as const;
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    expect(isInFlux(failed)).toBe(true);

    now.mockReturnValue(1_000_000 + RETRY_WAIT_MS - 1);
    expect(isInFlux(failed)).toBe(true);

    now.mockReturnValue(1_000_000 + RETRY_WAIT_MS);
    expect(isInFlux(failed)).toBe(false);
  });

  it('times each failed action from when it was first seen', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(2_000_000);
    expect(isInFlux({ id: 'fail-a', decision: 'approved', status: 'failed' })).toBe(true);

    now.mockReturnValue(2_000_000 + RETRY_WAIT_MS * 2);
    expect(isInFlux({ id: 'fail-b', decision: 'approved', status: 'failed' })).toBe(true);
    expect(isInFlux({ id: 'fail-a', decision: 'approved', status: 'failed' })).toBe(false);
  });

  it('is false for a failed gateless action, which is never retried', () => {
    jest.spyOn(Date, 'now').mockReturnValue(3_000_000);

    expect(
      isInFlux({ id: 'fail-gateless', decision: 'approved', status: 'failed', gate: 'none' })
    ).toBe(false);
  });

  it('is false once the new action (retry) has replaced the failed action', () => {
    expect(
      isInFlux({ id: 'fail-2', decision: 'approved', status: 'failed', supersededBy: 'retry' })
    ).toBe(false);
  });

  it('is true for a gateless proposal someone approved whose decision is not written yet', () => {
    expect(
      isInFlux({
        id: 'released-1',
        status: 'pending',
        gate: 'none',
        gateReleasedAt: '2026-01-01T00:00:00.000Z',
      })
    ).toBe(true);
  });

  it('is false for a gated proposal that keeps its mark while its gate waits again', () => {
    expect(
      isInFlux({
        id: 'reparked-1',
        status: 'pending',
        gate: 'workflow',
        gateReleasedAt: '2026-01-01T00:00:00.000Z',
      })
    ).toBe(false);
  });

  it('stops tracking a gateless approval once the server lifts its mark undecided', () => {
    inFlightDecisions.markUnseen('approve', 'lifted-1', RELEASED_AT);

    expect(
      isInFlux({
        id: 'lifted-1',
        status: 'pending',
        gate: 'none',
        liftedGateReleasedAt: RELEASED_AT,
      })
    ).toBe(false);
  });

  it('keeps tracking a gateless approval a read from before it does not show yet', () => {
    inFlightDecisions.markUnseen('approve', 'stale-1', RELEASED_AT);

    expect(isInFlux({ id: 'stale-1', status: 'pending', gate: 'none' })).toBe(true);
  });

  it('keeps tracking a gated approval the proposal does not show yet', () => {
    inFlightDecisions.markUnseen('approve', 'gated-1');

    expect(isInFlux({ id: 'gated-1', status: 'pending', gate: 'workflow' })).toBe(true);
  });
});

describe('getSettlingPollInterval', () => {
  afterEach(() => jest.restoreAllMocks());

  const running = { id: 'run-1', decision: 'approved', status: 'executing' } as const;

  it('does not poll when no proposal is in flux', () => {
    expect(
      getSettlingPollInterval([
        { id: 'p-1', status: 'pending' },
        { id: 'p-2', decision: 'approved', status: 'succeeded' },
      ])
    ).toBe(false);
  });

  it('polls at the regular interval for a proposal this tab did not approve', () => {
    expect(getSettlingPollInterval([running])).toBe(PROPOSAL_SETTLING_POLL_INTERVAL_MS);
  });

  it('polls faster for a proposal this tab approved, until the window ends', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(4_000_000);
    inFlightDecisions.recordApproval('run-1');

    now.mockReturnValue(4_000_000 + PROPOSAL_FAST_SETTLING_WINDOW_MS - 1);
    expect(getSettlingPollInterval([running])).toBe(PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS);

    now.mockReturnValue(4_000_000 + PROPOSAL_FAST_SETTLING_WINDOW_MS);
    expect(getSettlingPollInterval([running])).toBe(PROPOSAL_SETTLING_POLL_INTERVAL_MS);
  });

  it('polls faster when any listed proposal is one this tab approved', () => {
    inFlightDecisions.recordApproval('run-2');

    expect(
      getSettlingPollInterval([running, { id: 'run-2', decision: 'approved', status: 'executing' }])
    ).toBe(PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS);
  });

  it('does not poll for a proposal this tab approved once it has settled', () => {
    inFlightDecisions.recordApproval('done-1');

    expect(
      getSettlingPollInterval([{ id: 'done-1', decision: 'approved', status: 'succeeded' }])
    ).toBe(false);
  });
});

describe('isDecisionShown', () => {
  it('is true for a gateless proposal whose unseen approval the server lifted', () => {
    inFlightDecisions.markUnseen('approve', 'g-1', RELEASED_AT);

    expect(
      isDecisionShown({
        id: 'g-1',
        status: 'pending',
        gate: 'none',
        liftedGateReleasedAt: RELEASED_AT,
      })
    ).toBe(true);
  });

  it('is false for a read of a gateless proposal from before its unseen approval', () => {
    inFlightDecisions.markUnseen('approve', 'g-1', RELEASED_AT);

    expect(isDecisionShown({ id: 'g-1', status: 'pending', gate: 'none' })).toBe(false);
  });

  it('is true when the server lifted a later approval than the unseen one', () => {
    inFlightDecisions.markUnseen('approve', 'g-1', RELEASED_AT);

    expect(
      isDecisionShown({
        id: 'g-1',
        status: 'pending',
        gate: 'none',
        liftedGateReleasedAt: '2026-01-01T00:10:00.000Z',
      })
    ).toBe(true);
  });

  it('is false when the server lifted an earlier approval than the unseen one', () => {
    inFlightDecisions.markUnseen('approve', 'g-1', RELEASED_AT);

    expect(
      isDecisionShown({
        id: 'g-1',
        status: 'pending',
        gate: 'none',
        liftedGateReleasedAt: '2025-12-31T00:00:00.000Z',
      })
    ).toBe(false);
  });

  it('is false for a gateless proposal whose approval is being resolved', () => {
    inFlightDecisions.markUnseen('approve', 'g-1', RELEASED_AT);

    expect(
      isDecisionShown({ id: 'g-1', status: 'pending', gate: 'none', gateReleasedAt: RELEASED_AT })
    ).toBe(false);
  });

  it('is false for an undecided gated proposal', () => {
    expect(isDecisionShown({ id: 'p-1', status: 'pending', gate: 'workflow' })).toBe(false);
  });
});

describe('useConversationProposals', () => {
  it('calls GET on the proposals URL scoped to the conversation, with no status filter', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ proposals: [], total: 0 });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useConversationProposals('conv-42'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // Decided proposals matter here too — the investigation's own history, not just what still
    // needs a human — so unlike `usePendingProposals` this carries no `status` filter.
    expect(http.get).toHaveBeenCalledWith(PROPOSALS_INTERNAL_URL, {
      version: PROPOSALS_API_VERSION,
      query: {
        conversationId: 'conv-42',
        excludeSuperseded: true,
        order: 'newest',
        size: MAX_PROPOSALS_PAGE_SIZE,
        from: 0,
      },
    });
  });

  it('returns the data from the API', async () => {
    const http = makeHttp();
    const mockResponse = {
      proposals: [{ id: 'p-1', status: 'succeeded', decision: 'approved' }],
      total: 1,
    };
    http.get.mockResolvedValue(mockResponse);
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useConversationProposals('conv-42'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ pages: [mockResponse], pageParams: [undefined] });
  });

  it("pages past the API cap rather than silently losing a conversation's older proposals", async () => {
    const http = makeHttp();
    // `total` (2), not the API's per-page cap, is what should end paging — the point is that a
    // conversation with more proposals than one page holds still gets all of them via
    // `fetchNextPage`, not that this specific test has to reach the real 100-row cap.
    const firstPage = { proposals: [{ id: 'p-1' }], total: 2 };
    const secondPage = { proposals: [{ id: 'p-2' }], total: 2 };
    http.get.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(secondPage);
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useConversationProposals('conv-42'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);

    await result.current.fetchNextPage();

    // `from` is the rows actually loaded so far (1, from the first page's own response),
    // not the page size — the API caps how much a page can return, not the offset step.
    expect(http.get).toHaveBeenLastCalledWith(PROPOSALS_INTERNAL_URL, {
      version: PROPOSALS_API_VERSION,
      query: {
        conversationId: 'conv-42',
        excludeSuperseded: true,
        order: 'newest',
        size: MAX_PROPOSALS_PAGE_SIZE,
        from: 1,
      },
    });
    await waitFor(() => expect(result.current.data?.pages).toEqual([firstPage, secondPage]));
    expect(result.current.hasNextPage).toBe(false);
  });

  describe('polling', () => {
    const failedOriginal = { id: 'p-1', status: 'failed', decision: 'approved' };
    const retry = { id: 'p-2', status: 'pending', rootProposalId: 'p-1' };

    it('keeps polling after a failure until its retry replaces the original', async () => {
      const http = makeHttp();
      http.get
        .mockResolvedValueOnce({ proposals: [failedOriginal], total: 1 })
        .mockResolvedValue({ proposals: [retry], total: 1 });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper, queryClient } = createWrapper();
      const { result } = renderHook(() => useConversationProposals('conv-42'), {
        wrapper: Wrapper,
      });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Read the cache, not the rendered result: the poll refetches outside React's batching.
      await waitFor(() =>
        expect(
          queryClient.getQueryData<{ pages: Array<{ proposals: unknown[] }> }>(
            queryKeys.proposals.forConversation('conv-42')
          )?.pages[0].proposals
        ).toEqual([retry])
      );
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    it('stops polling once a failed proposal has its retry', async () => {
      const http = makeHttp();
      http.get.mockResolvedValue({
        proposals: [{ ...failedOriginal, supersededBy: 'p-2' }],
        total: 1,
      });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper } = createWrapper();
      const { result } = renderHook(() => useConversationProposals('conv-42'), {
        wrapper: Wrapper,
      });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, PROPOSAL_SETTLING_POLL_INTERVAL_MS * 3));
      });

      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });

  it('uses a query key distinct from usePendingProposals, so the two caches never collide', () => {
    expect(queryKeys.proposals.forConversation('conv-42')).not.toEqual(
      queryKeys.proposals.list('conv-42')
    );
  });

  it("does not keep the previous conversation's proposals on screen while the next one loads", async () => {
    const http = makeHttp();
    const convAProposals = { proposals: [{ id: 'a-1' }], total: 1 };
    const convBProposals = { proposals: [{ id: 'b-1' }], total: 1 };
    http.get.mockImplementation((_url, { query }: { query: { conversationId: string } }) =>
      Promise.resolve(query.conversationId === 'conv-a' ? convAProposals : convBProposals)
    );
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result, rerender } = renderHook(
      ({ conversationId }) => useConversationProposals(conversationId),
      { wrapper: Wrapper, initialProps: { conversationId: 'conv-a' } }
    );
    await waitFor(() =>
      expect(result.current.data).toEqual({ pages: [convAProposals], pageParams: [undefined] })
    );

    // A row keyed by `conv-a`'s proposal must not still be on screen, un-flagged as stale, once
    // the analyst has navigated to `conv-b` — that is what would let an approve/dismiss click
    // land on the wrong investigation.
    rerender({ conversationId: 'conv-b' });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();

    await waitFor(() =>
      expect(result.current.data).toEqual({ pages: [convBProposals], pageParams: [undefined] })
    );
  });
});

describe('useProposal', () => {
  it('fetches the proposal by id', async () => {
    const http = makeHttp();
    const mockProposal = { id: 'p-1', status: 'pending' };
    http.get.mockResolvedValue(mockProposal);
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(`${PROPOSALS_INTERNAL_URL}/p-1`, {
      version: PROPOSALS_API_VERSION,
    });
    expect(result.current.data).toEqual(mockProposal);
  });

  it('percent-encodes special characters in id when fetching', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ id: 'org/repo#42', status: 'pending' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useProposal('org/repo#42'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(
      `${PROPOSALS_INTERNAL_URL}/org%2Frepo%2342`,
      expect.any(Object)
    );
  });

  it('does not fetch when id is undefined', () => {
    const http = makeHttp();
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    renderHook(() => useProposal(undefined), { wrapper: Wrapper });

    expect(http.get).not.toHaveBeenCalled();
  });

  it('enters error state when the API call rejects with a 404', async () => {
    const http = makeHttp();
    // Use a 404 so retryOnTransientError returns false immediately (no retries).
    http.get.mockRejectedValue(makeHttpFetchError(404));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useProposal('missing'), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it('polls a proposal this tab approved at the faster interval, and at the regular one once the window ends', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.get.mockResolvedValue({ id: 'run-1', decision: 'approved', status: 'executing' });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);
      inFlightDecisions.recordApproval('run-1');

      const { Wrapper } = createWrapper();
      renderHook(() => useProposal('run-1'), { wrapper: Wrapper });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS * 3);
      });
      expect(http.get).toHaveBeenCalledTimes(4);

      // Only the clock moves. The poll that is already due is the last one at the faster interval.
      jest.setSystemTime(Date.now() + PROPOSAL_FAST_SETTLING_WINDOW_MS);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(PROPOSAL_SETTLING_POLL_INTERVAL_MS * 2);
      });
      expect(http.get).toHaveBeenCalledTimes(6);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('when a later revision loads', () => {
    const mockProposals = (proposals: Record<string, object>) => {
      const http = makeHttp();
      http.get.mockImplementation(async (url: string) => {
        const proposal = proposals[url.split('/').pop() ?? ''];
        if (proposal instanceof Error) {
          throw proposal;
        }
        return proposal;
      });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);
      return http;
    };

    it('refetches the earlier revision in the same chain, so its card reads as replaced', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.data?.status).toBe('pending'));

      proposals['p-1'] = { ...proposals['p-1'], status: 'superseded', supersededBy: 'p-2' };
      renderHook(() => useProposal('p-2'), { wrapper: Wrapper });

      await waitFor(() => expect(earlier.result.current.data?.status).toBe('superseded'));
    });

    it('refetches every earlier revision when two revisions land before the card refreshes', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
        'p-3': { id: 'p-3', rootProposalId: 'p-1', revision: 3, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      const second = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(second.result.current.isSuccess).toBe(true));

      proposals['p-1'] = { ...proposals['p-1'], status: 'superseded' };
      proposals['p-2'] = { ...proposals['p-2'], status: 'superseded' };
      renderHook(() => useProposal('p-3'), { wrapper: Wrapper });

      await waitFor(() => {
        expect(first.result.current.data?.status).toBe('superseded');
        expect(second.result.current.data?.status).toBe('superseded');
      });
    });

    it('does not refetch an earlier revision that already reads as replaced', async () => {
      const proposals: Record<string, object> = {
        'p-1': {
          id: 'p-1',
          rootProposalId: 'p-1',
          revision: 1,
          status: 'superseded',
          supersededBy: 'p-2',
        },
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          supersedes: 'p-1',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const replaced = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(replaced.result.current.isSuccess).toBe(true));
      const latest = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));

      const fetchesOfReplaced = http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'));
      expect(fetchesOfReplaced).toHaveLength(1);
    });

    it('refetches an earlier revision that is marked replaced only by supersededBy', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'no_action' },
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.data?.status).toBe('no_action'));

      proposals['p-1'] = { ...proposals['p-1'], supersededBy: 'p-2' };
      renderHook(() => useProposal('p-2'), { wrapper: Wrapper });

      await waitFor(() => expect(earlier.result.current.data?.supersededBy).toBe('p-2'));
    });

    it('refreshes all earlier revisions in one call that joins a fetch already in flight', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
        'p-3': { id: 'p-3', rootProposalId: 'p-1', revision: 3, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper, queryClient } = createWrapper();

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      const second = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
      await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

      proposals['p-1'] = { ...proposals['p-1'], status: 'superseded', supersededBy: 'p-3' };
      proposals['p-2'] = { ...proposals['p-2'], status: 'superseded', supersededBy: 'p-3' };
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      renderHook(() => useProposal('p-3'), { wrapper: Wrapper });

      await waitFor(() => expect(invalidateSpy).toHaveBeenCalledTimes(1));
      expect(invalidateSpy).toHaveBeenCalledWith(expect.any(Object), { cancelRefetch: false });
    });

    it('lets an earlier revision fetch that is already in flight finish instead of restarting it', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-3': { id: 'p-3', rootProposalId: 'p-1', revision: 3, status: 'pending' },
      };
      const http = mockProposals(proposals);
      const { Wrapper, queryClient } = createWrapper();

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      http.get.mockImplementationOnce(async () => {
        await gate;
        return proposals['p-1'];
      });
      let isSettled = false;
      const inFlight = queryClient
        .refetchQueries({ queryKey: queryKeys.proposals.detail('p-1') })
        .then(() => {
          isSettled = true;
        });
      const fetchesOfEarlier = () => http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'));
      await waitFor(() => expect(fetchesOfEarlier()).toHaveLength(2));

      const latest = renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
      await act(async () => {});

      expect(fetchesOfEarlier()).toHaveLength(2);
      expect(isSettled).toBe(false);
      // The new revision marked the card's query invalid, and did not skip it for being in flight.
      expect(queryClient.getQueryState(queryKeys.proposals.detail('p-1'))?.isInvalidated).toBe(
        true
      );

      proposals['p-1'] = { ...proposals['p-1'], status: 'superseded', supersededBy: 'p-3' };
      release();
      await act(async () => {
        await inFlight;
      });

      expect(isSettled).toBe(true);
      expect(fetchesOfEarlier()).toHaveLength(2);
    });

    it('does not refresh a later revision when an earlier revision loads after it', async () => {
      const proposals: Record<string, object> = {
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          status: 'superseded',
          supersededBy: 'p-3',
        },
        'p-3': { id: 'p-3', rootProposalId: 'p-1', revision: 3, status: 'pending' },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const current = renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(current.result.current.isSuccess).toBe(true));
      const earlier = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.isSuccess).toBe(true));
      await act(async () => {});

      expect(http.get.mock.calls.filter(([url]) => url.endsWith('/p-3'))).toHaveLength(1);
    });

    it('does not repeat the refresh for a card whose own new request still reads open', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.isSuccess).toBe(true));
      const latest = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
      await act(async () => {});

      // One read to load it, and one refresh that reads the server again. No second refresh.
      expect(http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'))).toHaveLength(2);
    });

    it('refreshes an earlier card whose first read was still loading and reads open when it arrives', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          supersedes: 'p-1',
          status: 'pending',
        },
        'p-3': {
          id: 'p-3',
          rootProposalId: 'p-1',
          revision: 3,
          supersedes: 'p-2',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();
      const fetchesOf = (id: string) => http.get.mock.calls.filter(([url]) => url.endsWith(id));

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

      // The first read of p-2 happens before p-3 exists, and answers after p-3 loaded.
      const staleRead = proposals['p-2'];
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      http.get.mockImplementationOnce(async () => {
        await gate;
        return staleRead;
      });
      const second = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(fetchesOf('/p-2')).toHaveLength(1));

      proposals['p-1'] = { ...proposals['p-1'], status: 'superseded', supersededBy: 'p-2' };
      proposals['p-2'] = { ...staleRead, status: 'superseded', supersededBy: 'p-3' };
      renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(first.result.current.data?.supersededBy).toBe('p-2'));
      expect(second.result.current.data).toBeUndefined();

      release();
      await waitFor(() => expect(second.result.current.data?.supersededBy).toBe('p-3'));

      // Each card gets one new read. The card that was refreshed first is not read again.
      expect(fetchesOf('/p-2')).toHaveLength(2);
      expect(fetchesOf('/p-1')).toHaveLength(2);
    });

    it('does not refetch a card that reads replaced when its successor is already cached', async () => {
      const proposals: Record<string, object> = {
        'p-1': {
          id: 'p-1',
          rootProposalId: 'p-1',
          revision: 1,
          status: 'superseded',
          supersededBy: 'p-2',
        },
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          supersedes: 'p-1',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const latest = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.isSuccess).toBe(true));
      await act(async () => {});

      expect(http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'))).toHaveLength(1);
    });

    it('refreshes an earlier card whose stale first read arrives after a later revision loaded and the revision between them has no cached card', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-3': {
          id: 'p-3',
          rootProposalId: 'p-1',
          revision: 3,
          supersedes: 'p-2',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      // The first read of p-1 happens before p-2 and p-3 exist, and answers after p-3 loaded.
      const staleRead = proposals['p-1'];
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      http.get.mockImplementationOnce(async () => {
        await gate;
        return staleRead;
      });
      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(http.get).toHaveBeenCalledTimes(1));

      proposals['p-1'] = { ...staleRead, status: 'superseded', supersededBy: 'p-2' };
      const latest = renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));

      release();
      await waitFor(() => expect(first.result.current.data?.supersededBy).toBe('p-2'));
    });

    it('does not refetch the current revision when only earlier revisions are cached', async () => {
      const proposals: Record<string, object> = {
        'p-1': {
          id: 'p-1',
          rootProposalId: 'p-1',
          revision: 1,
          status: 'superseded',
          supersededBy: 'p-2',
        },
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          supersedes: 'p-1',
          status: 'superseded',
          supersededBy: 'p-3',
        },
        'p-3': {
          id: 'p-3',
          rootProposalId: 'p-1',
          revision: 3,
          supersedes: 'p-2',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      const second = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
      await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
      const latest = renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
      await act(async () => {});

      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('does not refetch a card because a later revision of another chain is already cached', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'q-3': {
          id: 'q-3',
          rootProposalId: 'q-1',
          revision: 3,
          supersedes: 'q-2',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const other = renderHook(() => useProposal('q-3'), { wrapper: Wrapper });
      await waitFor(() => expect(other.result.current.isSuccess).toBe(true));
      const unrelated = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(unrelated.result.current.isSuccess).toBe(true));
      await act(async () => {});

      expect(http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'))).toHaveLength(1);
    });

    it('refreshes a decided card that is not marked replaced when its successor is already cached', async () => {
      const proposals: Record<string, object> = {
        'p-1': {
          id: 'p-1',
          rootProposalId: 'p-1',
          revision: 1,
          status: 'no_action',
          decision: 'approved',
          supersededBy: 'p-2',
        },
        'p-2': {
          id: 'p-2',
          rootProposalId: 'p-1',
          revision: 2,
          supersedes: 'p-1',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const latest = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));

      const { supersededBy, ...staleRead } = proposals['p-1'] as Record<string, unknown>;
      http.get.mockImplementationOnce(async () => staleRead);
      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });

      await waitFor(() => expect(earlier.result.current.data?.supersededBy).toBe('p-2'));
      expect(http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'))).toHaveLength(2);
    });

    it('refreshes the original of a retried revision, which has the same revision number', async () => {
      const proposals: Record<string, object> = {
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'failed' },
        'p-2b': { id: 'p-2b', rootProposalId: 'p-1', revision: 2, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const original = renderHook(() => useProposal('p-2'), { wrapper: Wrapper });
      await waitFor(() => expect(original.result.current.data?.status).toBe('failed'));

      proposals['p-2'] = { ...proposals['p-2'], supersededBy: 'p-2b' };
      renderHook(() => useProposal('p-2b'), { wrapper: Wrapper });

      await waitFor(() => expect(original.result.current.data?.supersededBy).toBe('p-2b'));
    });

    it('checks once more when the refresh returns a state that still reads as open', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'p-3': { id: 'p-3', rootProposalId: 'p-1', revision: 3, status: 'pending' },
      };
      const http = mockProposals(proposals);
      const { Wrapper, queryClient } = createWrapper();

      const first = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

      // This request reads the server before the later revision exists, and answers after it.
      const staleRead = proposals['p-1'];
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      http.get.mockImplementationOnce(async () => {
        await gate;
        return staleRead;
      });
      const inFlight = queryClient.refetchQueries({
        queryKey: queryKeys.proposals.detail('p-1'),
      });
      const fetchesOfEarlier = () => http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'));
      await waitFor(() => expect(fetchesOfEarlier()).toHaveLength(2));

      const latest = renderHook(() => useProposal('p-3'), { wrapper: Wrapper });
      await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
      await act(async () => {});

      proposals['p-1'] = { ...staleRead, status: 'superseded', supersededBy: 'p-3' };
      release();
      await act(async () => {
        await inFlight;
      });

      await waitFor(() => expect(first.result.current.data?.supersededBy).toBe('p-3'));
      expect(fetchesOfEarlier()).toHaveLength(3);
    });

    it('refetches an earlier revision whose card shows a load error, even if its old data reads as replaced', async () => {
      const replaced = {
        id: 'p-1',
        rootProposalId: 'p-1',
        revision: 1,
        status: 'superseded',
        supersededBy: 'p-2',
      };
      const proposals: Record<string, object> = {
        'p-1': replaced,
        'p-2': { id: 'p-2', rootProposalId: 'p-1', revision: 2, status: 'pending' },
      };
      mockProposals(proposals);
      const { Wrapper, queryClient } = createWrapper();

      const earlier = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(earlier.result.current.isSuccess).toBe(true));

      proposals['p-1'] = makeHttpFetchError(404);
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: queryKeys.proposals.detail('p-1') });
      });
      await waitFor(() => expect(earlier.result.current.isError).toBe(true));

      proposals['p-1'] = replaced;
      renderHook(() => useProposal('p-2'), { wrapper: Wrapper });

      await waitFor(() => expect(earlier.result.current.isError).toBe(false));
    });

    it('leaves proposals from another chain alone', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
        'q-2': {
          id: 'q-2',
          rootProposalId: 'q-1',
          revision: 2,
          supersedes: 'q-1',
          status: 'pending',
        },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const unrelated = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(unrelated.result.current.isSuccess).toBe(true));
      const other = renderHook(() => useProposal('q-2'), { wrapper: Wrapper });
      await waitFor(() => expect(other.result.current.isSuccess).toBe(true));

      const fetchesOfUnrelated = http.get.mock.calls.filter(([url]) => url.endsWith('/p-1'));
      expect(fetchesOfUnrelated).toHaveLength(1);
    });

    it('does not refetch anything for a first revision', async () => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
      };
      const http = mockProposals(proposals);
      const { Wrapper } = createWrapper();

      const { result } = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });
});

describe('when a proposal of a polled conversation is decided elsewhere', () => {
  const open = { conversationId: 'c-1', revision: 1, status: 'pending' };
  const decided = { status: 'no_action', decision: 'dismissed' };

  const setup = (server: Record<string, Record<string, unknown>>) => {
    const http = makeHttp();
    const listFailure: { error?: Error } = {};
    const listHold: { until?: Promise<void> } = {};
    const listLatency = { ms: 0 };
    const listPage = { size: 0 };
    const events: string[] = [];
    http.get.mockImplementation(async (url: string) => {
      events.push(url === PROPOSALS_INTERNAL_URL ? 'list' : 'detail');
      if (url === PROPOSALS_INTERNAL_URL) {
        if (listFailure.error) {
          throw listFailure.error;
        }
        // A response carries its own objects, so a comparison reads the fields, not the identity.
        const proposals = Object.values(server).map((row) => ({ ...row }));
        if (listLatency.ms > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, listLatency.ms));
        }
        await listHold.until;
        // A page holds the first rows only, like the API with its page size.
        const page = listPage.size > 0 ? proposals.slice(0, listPage.size) : proposals;
        return { proposals: page, total: proposals.length };
      }
      return server[url.split('/').pop() ?? ''];
    });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);
    const fetchesOfList = () =>
      http.get.mock.calls.filter(([url]) => url === PROPOSALS_INTERNAL_URL);
    const fetchesOf = (id: string) => http.get.mock.calls.filter(([url]) => url.endsWith(`/${id}`));
    return {
      http,
      listFailure,
      listHold,
      listLatency,
      listPage,
      events,
      fetchesOfList,
      fetchesOf,
      ...createWrapper(),
    };
  };

  const advance = (ms: number) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });

  const setVisibility = (state: 'visible' | 'hidden') =>
    focusManager.setFocused(state === 'visible');

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
    jest.useRealTimers();
  });

  it('changes an open card to the decided state after the interval, without a click', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { http, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.data?.status).toBe('pending'));

    server['p-1'] = { ...server['p-1'], ...decided };
    await advance(CONVERSATION_POLL_INTERVAL_MS);

    await waitFor(() => expect(card.result.current.data?.status).toBe('no_action'));
    expect(http.get).toHaveBeenCalledWith(
      PROPOSALS_INTERNAL_URL,
      expect.objectContaining({
        query: {
          conversationId: 'c-1',
          size: MAX_PROPOSALS_PAGE_SIZE,
          order: 'newest',
          includeActionMetadata: false,
        },
      })
    );
  });

  it('does not refetch a card when the list matches it, although the list has null for a missing key', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { fetchesOf, fetchesOfList, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    await advance(CONVERSATION_POLL_INTERVAL_MS * 2);

    expect(fetchesOfList()).toHaveLength(2);
    expect(fetchesOf('p-1')).toHaveLength(1);
  });

  it.each([3, 120])(
    'sends one list request per interval for %s open cards, and no detail request',
    async (cardCount) => {
      const ids = Array.from({ length: cardCount }, (_, index) => `p-${index + 1}`);
      const server = Object.fromEntries(ids.map((id) => [id, { id, ...open }]));
      const { http, fetchesOfList, Wrapper } = setup(server);

      // The cards mount 100 ms apart, so their timers fire at different times.
      const cards: Array<{ result: { current: { isSuccess: boolean } } }> = [];
      for (const id of ids) {
        cards.push(renderHook(() => useProposal(id), { wrapper: Wrapper }));
        await advance(100);
      }
      await waitFor(() => expect(cards.every((card) => card.result.current.isSuccess)).toBe(true));

      // The first card reads the list at about 15 s and 30 s. The timers of the other cards find
      // it fresh. The extra second covers the time that each timer starts after its card mounts.
      await advance(CONVERSATION_POLL_INTERVAL_MS * 2 - ids.length * 100 + 1000);

      expect(fetchesOfList()).toHaveLength(2);
      const detailReads = http.get.mock.calls.filter(([url]) => url !== PROPOSALS_INTERNAL_URL);
      expect(detailReads).toHaveLength(ids.length);
    }
  );

  it('compares the list with the cache once for a list read that several cards share', async () => {
    const server = {
      'p-1': { id: 'p-1', ...open },
      'p-2': { id: 'p-2', ...open },
      'p-3': { id: 'p-3', ...open },
    };
    const { Wrapper, queryClient } = setup(server);
    const cards = ['p-1', 'p-2', 'p-3'].map((id) =>
      renderHook(() => useProposal(id), { wrapper: Wrapper })
    );
    await waitFor(() => expect(cards.every((card) => card.result.current.isSuccess)).toBe(true));

    const findSpy = jest.spyOn(queryClient.getQueryCache(), 'find');
    await advance(CONVERSATION_POLL_INTERVAL_MS);

    // One lookup of a cached detail for each proposal of the list, not for each card.
    const detailLookups = findSpy.mock.calls.filter(([queryKey]) => queryKey[1] === 'detail');
    expect(detailLookups).toHaveLength(Object.keys(server).length);
  });

  describe('the conversation of the chat, which the Agent Builder owns', () => {
    const mountCardAndConversation = (server: Record<string, Record<string, unknown>>) => {
      const setupResult = setup(server);
      const { events, Wrapper } = setupResult;
      const readConversation = jest.fn(async () => {
        events.push('conversation');
        return { id: 'c-1' };
      });
      const mounted = renderHook(
        () => ({
          card: useProposal('p-1'),
          conversation: useQuery({
            queryKey: queryKeys.proposals.agentBuilderConversation('c-1'),
            queryFn: readConversation,
          }),
        }),
        { wrapper: Wrapper }
      );
      return { ...setupResult, mounted, readConversation };
    };

    it('is refetched, after the details, when a card is replaced', async () => {
      const server: Record<string, Record<string, unknown>> = {
        'p-1': { id: 'p-1', ...open },
      };
      const { mounted, events, readConversation } = mountCardAndConversation(server);
      await waitFor(() => expect(mounted.result.current.conversation.isSuccess).toBe(true));
      await waitFor(() => expect(mounted.result.current.card.isSuccess).toBe(true));
      events.length = 0;

      server['p-1'] = { ...server['p-1'], status: 'superseded', supersededBy: 'p-2' };
      await advance(CONVERSATION_POLL_INTERVAL_MS);

      await waitFor(() => expect(readConversation).toHaveBeenCalledTimes(2));
      // The server attaches the card of the replacement after it marks the old one, so the chat
      // reads the conversation last.
      expect(events).toEqual(['list', 'detail', 'conversation']);
    });

    it('is not refetched when a card is decided, because no card was added', async () => {
      const server: Record<string, Record<string, unknown>> = {
        'p-1': { id: 'p-1', ...open },
      };
      const { mounted, readConversation } = mountCardAndConversation(server);
      await waitFor(() => expect(mounted.result.current.conversation.isSuccess).toBe(true));
      await waitFor(() => expect(mounted.result.current.card.isSuccess).toBe(true));

      server['p-1'] = { ...server['p-1'], ...decided };
      await advance(CONVERSATION_POLL_INTERVAL_MS);

      await waitFor(() => expect(mounted.result.current.card.data?.status).toBe('no_action'));
      expect(readConversation).toHaveBeenCalledTimes(1);
    });
  });

  it('reads the list at every interval, however long a response takes', async () => {
    const server: Record<string, Record<string, unknown>> = {
      'p-1': { id: 'p-1', ...open },
    };
    const { fetchesOfList, listLatency, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    // Each response takes 2 s, which is longer than the 1 s margin of the shared read.
    listLatency.ms = 2000;
    await advance(CONVERSATION_POLL_INTERVAL_MS * 4 + 1000);

    expect(fetchesOfList()).toHaveLength(4);
  });

  it('sends one list request per interval for staggered cards while the list request fails', async () => {
    const ids = ['p-1', 'p-2', 'p-3'];
    const server: Record<string, Record<string, unknown>> = Object.fromEntries(
      ids.map((id) => [id, { id, ...open }])
    );
    const { listFailure, fetchesOfList, Wrapper } = setup(server);

    // The cards mount 100 ms apart, so their timers fire at different times.
    const cards: Array<{ result: { current: { isSuccess: boolean } } }> = [];
    for (const id of ids) {
      cards.push(renderHook(() => useProposal(id), { wrapper: Wrapper }));
      await advance(100);
    }
    await waitFor(() => expect(cards.every((card) => card.result.current.isSuccess)).toBe(true));

    listFailure.error = makeHttpFetchError(500);
    await advance(CONVERSATION_POLL_INTERVAL_MS + 1000);

    expect(fetchesOfList()).toHaveLength(1);
  });

  it('keeps one list request in flight for a conversation, however long a response takes', async () => {
    const server: Record<string, Record<string, unknown>> = {
      'p-1': { id: 'p-1', ...open },
    };
    const { fetchesOfList, listLatency, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    // The response takes 20 s, so the timer of the next interval fires while it is still pending.
    listLatency.ms = 20_000;
    await advance(CONVERSATION_POLL_INTERVAL_MS * 2 + 1000);

    expect(fetchesOfList()).toHaveLength(1);
  });

  it('starts a new read when the old one is still pending after two intervals', async () => {
    const server: Record<string, Record<string, unknown>> = {
      'p-1': { id: 'p-1', ...open },
    };
    const { fetchesOfList, listLatency, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    // The request never answers, and it cannot be aborted, like a call that waits for a
    // `Retry-After` in Kibana's HTTP layer.
    listLatency.ms = 1_000_000;
    await advance(CONVERSATION_POLL_INTERVAL_MS * 3 + 1000);

    // The first read starts at 15 s. It holds the slot for two intervals, so the next read is at 45 s.
    expect(fetchesOfList()).toHaveLength(2);
  });

  it('does not let an old read release the slot of a newer read', async () => {
    const server: Record<string, Record<string, unknown>> = {
      'p-1': { id: 'p-1', ...open },
    };
    const { fetchesOfList, listLatency, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    // Each read takes 40 s. The read from 15 s ends at 55 s, while the read from 45 s is pending.
    listLatency.ms = 40_000;
    await advance(CONVERSATION_POLL_INTERVAL_MS * 4 + 1000);

    // The old read must not free the slot, so the tick at 60 s starts no third read.
    expect(fetchesOfList()).toHaveLength(2);
  });

  it('sends no request for a card that the list page cuts off, so a conversation costs one request', async () => {
    // The list is newest first, and the page holds 3 rows. Three newer proposals fill it, so the
    // older open proposal `p-1` is not on the page. That limit is documented, not worked around.
    const closed = {
      conversationId: 'c-1',
      revision: 1,
      status: 'no_action',
      decision: 'dismissed',
    };
    const server: Record<string, Record<string, unknown>> = {
      'closed-1': { id: 'closed-1', ...closed },
      'closed-2': { id: 'closed-2', ...closed },
      'closed-3': { id: 'closed-3', ...closed },
      'p-1': { id: 'p-1', ...open },
    };
    const { listPage, fetchesOf, fetchesOfList, Wrapper } = setup(server);
    listPage.size = 3;
    const cutOff = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(cutOff.result.current.isSuccess).toBe(true));

    await advance(CONVERSATION_POLL_INTERVAL_MS * 2 + 1000);

    expect(fetchesOfList()).toHaveLength(2);
    expect(fetchesOf('p-1')).toHaveLength(1);
  });

  it('stops polling the conversation when its only open card is decided', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { fetchesOfList, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    server['p-1'] = { ...server['p-1'], ...decided };
    await advance(CONVERSATION_POLL_INTERVAL_MS);
    await waitFor(() => expect(card.result.current.data?.status).toBe('no_action'));
    const readsWhenDecided = fetchesOfList().length;
    await advance(CONVERSATION_POLL_INTERVAL_MS * 3);

    expect(fetchesOfList()).toHaveLength(readsWhenDecided);
  });

  it('stops polling the conversation when its only open card unmounts', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { fetchesOfList, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    card.unmount();
    await advance(CONVERSATION_POLL_INTERVAL_MS * 2);

    expect(fetchesOfList()).toHaveLength(0);
  });

  it('does not poll while the tab is hidden', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { fetchesOfList, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    setVisibility('hidden');
    await advance(CONVERSATION_POLL_INTERVAL_MS * 2);

    expect(fetchesOfList()).toHaveLength(0);
  });

  it('keeps the card as it is when the list request fails, and tries again at the next interval', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { listFailure, fetchesOf, fetchesOfList, Wrapper } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    listFailure.error = makeHttpFetchError(500);
    await advance(CONVERSATION_POLL_INTERVAL_MS);
    expect(card.result.current.data?.status).toBe('pending');
    expect(fetchesOf('p-1')).toHaveLength(1);

    delete listFailure.error;
    server['p-1'] = { ...server['p-1'], ...decided };
    await advance(CONVERSATION_POLL_INTERVAL_MS);

    await waitFor(() => expect(card.result.current.data?.status).toBe('no_action'));
    expect(fetchesOfList()).toHaveLength(2);
  });

  it('does not refresh a card whose detail was read while the list request was in flight', async () => {
    const server = { 'p-1': { id: 'p-1', ...open } };
    const { fetchesOf, fetchesOfList, listHold, Wrapper, queryClient } = setup(server);
    const card = renderHook(() => useProposal('p-1'), { wrapper: Wrapper });
    await waitFor(() => expect(card.result.current.isSuccess).toBe(true));

    // The list request starts and the server answers it with p-1 open. The answer arrives late.
    let release: () => void = () => {};
    listHold.until = new Promise<void>((resolve) => {
      release = resolve;
    });
    await advance(CONVERSATION_POLL_INTERVAL_MS);
    expect(fetchesOfList()).toHaveLength(1);

    // Meanwhile p-1 is decided, and its card reads that. The late list is older than the card.
    await advance(100);
    server['p-1'] = { ...server['p-1'], ...decided };
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: queryKeys.proposals.detail('p-1') });
    });
    release();
    await advance(1000);

    expect(card.result.current.data?.status).toBe('no_action');
    expect(fetchesOf('p-1')).toHaveLength(2);
  });
});

describe('useApproveProposal', () => {
  it('refetches the chat of the conversation it was approved in, which notes the decision', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'pending', conversationId: 'conv-1' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: {} });

    expect(invalidateSpy).toHaveBeenCalledWith(
      { queryKey: queryKeys.proposals.agentBuilderConversation('conv-1'), exact: true },
      { cancelRefetch: false }
    );
  });

  it('posts to the approve endpoint with the given body', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    // `onSuccess` polls the proposal directly until it reads a decision — see `waitForDecision`.
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({ id: 'p-1', body: { actionInput: { name: 'Rule' } } });

    expect(http.post).toHaveBeenCalledWith(`${PROPOSALS_INTERNAL_URL}/p-1/approve`, {
      version: PROPOSALS_API_VERSION,
      body: JSON.stringify({ actionInput: { name: 'Rule' } }),
    });
  });

  it('percent-encodes special characters in id when approving', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'org/repo#42', status: 'approved' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({ id: 'org/repo#42', body: {} });

    expect(http.post).toHaveBeenCalledWith(
      `${PROPOSALS_INTERNAL_URL}/org%2Frepo%2342/approve`,
      expect.any(Object)
    );
  });

  it('invalidates only the top-level proposals key on success (single call)', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: {} });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledTimes(1);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.proposals.all });
    });
  });

  it('bumps the cross-boundary decision signal, so a host with its own isolated QueryClient invalidates too', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const bumpSpy = jest.spyOn(proposalDecisionSignal, 'bump');

    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: {} });

    expect(bumpSpy).toHaveBeenCalledTimes(1);
    bumpSpy.mockRestore();
  });

  it('keeps polling the proposal until it reads a decision, rather than trusting the first look', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    http.get
      .mockResolvedValueOnce({ decision: undefined })
      .mockResolvedValueOnce({ decision: undefined })
      .mockResolvedValueOnce({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({ id: 'p-1', body: {} });

    expect(http.get).toHaveBeenCalledTimes(3);
  });

  it('does not fail an already-successful decision over a transient read failure while polling', async () => {
    // The decide POST already succeeded by the time this poll runs — a network blip reading it
    // back is not a decision failure and must not be reported as one.
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    http.get
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).resolves.toEqual({
      id: 'p-1',
      status: 'approved',
    });
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('keeps the proposal in flux and approving until a list read shows its decision', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.post.mockResolvedValue({ id: 'slow-1', status: 'approved' });
      // The by-id read shows no decision for the whole wait.
      http.get.mockResolvedValue({ decision: undefined });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper } = createWrapper();
      const { result, rerender } = renderHook(
        ({ shown }) => ({
          approve: useApproveProposal(),
          approving: useIsApprovingProposal('slow-1', shown),
          declining: useIsDecliningProposal('slow-1', shown),
        }),
        { wrapper: Wrapper, initialProps: { shown: false } }
      );

      const approval = result.current.approve.mutateAsync({ id: 'slow-1', body: {} });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      await act(async () => {
        await approval;
      });

      expect(result.current.approve.isLoading).toBe(false);
      expect(result.current.approving).toBe(true);
      expect(result.current.declining).toBe(false);
      expect(isInFlux({ id: 'slow-1', decision: undefined, status: 'pending' })).toBe(true);
      expect(isInFlux({ id: 'other', decision: undefined, status: 'pending' })).toBe(false);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      });
      expect(isInFlux({ id: 'slow-1', decision: undefined, status: 'pending' })).toBe(true);

      // A list read shows the decision, so this row stops reading as approving.
      expect(isInFlux({ id: 'slow-1', decision: 'approved', status: 'succeeded' })).toBe(false);
      rerender({ shown: true });
      expect(result.current.approving).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops waiting for a decision when the proposal expires or has a newer revision', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'end-1', status: 'approved' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({ id: 'end-1', body: {} });
    expect(isInFlux({ id: 'end-1', decision: undefined, status: 'expired' })).toBe(false);

    await result.current.mutateAsync({ id: 'end-1', body: {} });
    expect(
      isInFlux({ id: 'end-1', decision: undefined, status: 'pending', supersededBy: 'end-2' })
    ).toBe(false);
  });

  it('keeps the proposal in flux when the list still shows no decision after the decision landed', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'lag-1', status: 'approved' });
    // The by-id read shows the decision. The list read can still show old data.
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({ id: 'lag-1', body: {} });

    expect(isInFlux({ id: 'lag-1', decision: undefined, status: 'pending' })).toBe(true);
    expect(isInFlux({ id: 'lag-1', decision: 'approved', status: 'succeeded' })).toBe(false);
  });

  it('rejects a gateless approval the server lifts once the proposal on screen is refetched, and leaves nothing unseen', async () => {
    const pending = { id: 'g-1', status: 'pending', gate: 'none' } as const;
    const lifted = { ...pending, liftedGateReleasedAt: RELEASED_AT };
    const http = makeHttp();
    http.post.mockResolvedValue({ ...pending, gateReleasedAt: RELEASED_AT });
    http.get.mockResolvedValueOnce(pending);
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({ proposal: useProposal('g-1'), approve: useApproveProposal() }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.proposal.data).toEqual(pending));

    // The settle read shows the lift; the refetch of the proposal on screen is held.
    let releaseRefetch: (proposal: typeof lifted) => void = () => {};
    http.get
      .mockResolvedValueOnce(lifted)
      .mockImplementationOnce(() => new Promise((resolve) => (releaseRefetch = resolve)));
    let rejection: unknown;
    const approval = result.current.approve
      .mutateAsync({ id: 'g-1', body: {} })
      .catch((error: unknown) => {
        rejection = error;
      });

    await waitFor(() => expect(http.get).toHaveBeenCalledTimes(3));
    expect(rejection).toBeUndefined();

    await act(async () => {
      releaseRefetch(lifted);
      await approval;
    });
    expect((rejection as Error).message).toContain('did not go through');
    await waitFor(() => expect(result.current.proposal.data).toEqual(lifted));
    expect(inFlightDecisions.hasUnseen('g-1')).toBe(false);
  });

  it('keeps a gateless approval in flux through reads from before it, until one shows its lift', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.post.mockResolvedValue({
        id: 'g-2',
        status: 'pending',
        gate: 'none',
        gateReleasedAt: RELEASED_AT,
      });
      http.get.mockResolvedValue({ status: 'pending', gate: 'none', gateReleasedAt: RELEASED_AT });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper } = createWrapper();
      const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

      const approval = result.current.mutateAsync({ id: 'g-2', body: {} });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      await act(async () => {
        await approval;
      });

      expect(isInFlux({ id: 'g-2', status: 'pending', gate: 'none' })).toBe(true);
      expect(
        isInFlux({
          id: 'g-2',
          status: 'pending',
          gate: 'none',
          liftedGateReleasedAt: RELEASED_AT,
        })
      ).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('surfaces the error when the API call rejects', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(new Error('Server error'));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow(
      'Server error'
    );
  });

  it('refetches the proposals when someone else decided first, before rejecting', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(makeHttpFetchError(409));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow('HTTP 409');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.proposals.all });
  });

  it('polls the proposal faster once the server accepts the approval', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'pending' });
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: {} });

    expect(
      getSettlingPollInterval([{ id: 'p-1', decision: 'approved', status: 'executing' }])
    ).toBe(PROPOSAL_FAST_SETTLING_POLL_INTERVAL_MS);
  });

  it('does not poll faster when the server rejects the approval', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(makeHttpFetchError(409));
    // Another approval won, and its action is running.
    http.get.mockResolvedValue({ id: 'p-1', decision: 'approved', status: 'executing' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });
    await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow('HTTP 409');

    expect(
      getSettlingPollInterval([{ id: 'p-1', decision: 'approved', status: 'executing' }])
    ).toBe(PROPOSAL_SETTLING_POLL_INTERVAL_MS);
  });

  it('refetches again once the decision that won is searchable', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.post.mockRejectedValue(makeHttpFetchError(409));
      // The write that won is not searchable at first, so the proposal still reads as decidable.
      http.get
        .mockResolvedValueOnce({ id: 'p-1', status: 'pending', gate: 'none' })
        .mockResolvedValue({
          id: 'p-1',
          status: 'pending',
          gate: 'none',
          gateReleasedAt: '2026-01-01T00:00:00.000Z',
        });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper, queryClient } = createWrapper();
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

      await act(async () => {
        await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow(
          'HTTP 409'
        );
      });
      expect(invalidateSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });

      expect(http.get).toHaveBeenCalledTimes(2);
      expect(invalidateSpy).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps polling a gated proposal whose mark shows before its decision', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.post.mockRejectedValue(makeHttpFetchError(409));
      // The gate stamps its mark first; its post-gate step writes the decision afterwards.
      http.get
        .mockResolvedValueOnce({
          id: 'p-1',
          status: 'pending',
          gate: 'workflow',
          gateReleasedAt: '2026-01-01T00:00:00.000Z',
        })
        .mockResolvedValue({
          id: 'p-1',
          status: 'pending',
          gate: 'workflow',
          gateReleasedAt: '2026-01-01T00:00:00.000Z',
          decision: 'approved',
        });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper, queryClient } = createWrapper();
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

      await act(async () => {
        await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow(
          'HTTP 409'
        );
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });

      expect(http.get).toHaveBeenCalledTimes(2);
      expect(invalidateSpy).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not refetch the proposals for a failure that is not a conflict', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(makeHttpFetchError(500));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useApproveProposal(), { wrapper: Wrapper });

    await expect(result.current.mutateAsync({ id: 'p-1', body: {} })).rejects.toThrow('HTTP 500');
    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

describe('after an approval ends, before the new data arrives', () => {
  it('never shows "not approving" with the old data while many observers share the list', async () => {
    let decided = false;
    const http = makeHttp();
    http.get.mockImplementation(async (url: string) => {
      const proposal = decided
        ? { id: 'p-1', decision: 'approved', status: 'executing' }
        : { id: 'p-1', status: 'pending' };
      // The list read is slower than the detail read, as with a real index.
      if (url.endsWith('/p-1')) {
        return proposal;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { proposals: [proposal], total: 1 };
    });
    http.post.mockImplementation(async () => {
      setTimeout(() => {
        decided = true;
      }, 300);
      return { id: 'p-1', status: 'pending' };
    });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);
    const { Wrapper } = createWrapper();
    const seen: string[] = [];

    const { result } = renderHook(
      () => {
        // The flyout reads this list in many components: the rows, the count and the badge.
        const list = useConversationProposals('conv-42');
        useConversationProposals('conv-42');
        useConversationProposals('conv-42');
        const approve = useApproveProposal();
        const proposal = list.data?.pages[0]?.proposals[0];
        const isApproving = useIsApprovingProposal('p-1', isDecisionShown(proposal));
        const state = `approving=${isApproving} status=${proposal?.status}`;
        if (seen[seen.length - 1] !== state) {
          seen.push(state);
        }
        return approve;
      },
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(seen).toContain('approving=false status=pending'));

    await result.current.mutateAsync({ id: 'p-1', body: { actionInput: {} } as never });
    await waitFor(() => expect(seen[seen.length - 1]).toBe('approving=false status=executing'));

    // After approving starts, the list never shows old data with "not approving".
    const afterStart = seen.slice(seen.indexOf('approving=true status=pending'));
    expect(afterStart[0]).toBe('approving=true status=pending');
    expect(afterStart).not.toContain('approving=false status=pending');
    expect(afterStart[afterStart.length - 1]).toBe('approving=false status=executing');
  });
});

describe('useDismissProposal', () => {
  it('posts to the dismiss endpoint with the given body', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'dismissed' });
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useDismissProposal(), { wrapper: Wrapper });

    await result.current.mutateAsync({
      id: 'p-1',
      body: { dismissReason: 'no_reason', rationale: 'Not relevant' },
    });

    expect(http.post).toHaveBeenCalledWith(`${PROPOSALS_INTERNAL_URL}/p-1/dismiss`, {
      version: PROPOSALS_API_VERSION,
      body: JSON.stringify({ dismissReason: 'no_reason', rationale: 'Not relevant' }),
    });
  });

  it('refetches the chat of the conversation it was declined in, which notes the decision', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'dismissed', conversationId: 'conv-1' });
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useDismissProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: { dismissReason: 'no_reason' } });

    expect(invalidateSpy).toHaveBeenCalledWith(
      { queryKey: queryKeys.proposals.agentBuilderConversation('conv-1'), exact: true },
      { cancelRefetch: false }
    );
  });

  it('invalidates only the top-level proposals key on success (single call)', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'dismissed' });
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useDismissProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1', body: { dismissReason: 'no_reason' } });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledTimes(1);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.proposals.all });
    });
  });

  it('surfaces the error when the API call rejects', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(new Error('Conflict'));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useDismissProposal(), { wrapper: Wrapper });

    await expect(
      result.current.mutateAsync({ id: 'p-1', body: { dismissReason: 'no_reason' } })
    ).rejects.toThrow('Conflict');
  });

  it('refetches the proposals when someone else decided first, before rejecting', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(makeHttpFetchError(409));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useDismissProposal(), { wrapper: Wrapper });

    await expect(
      result.current.mutateAsync({ id: 'p-1', body: { dismissReason: 'no_reason' } })
    ).rejects.toThrow('HTTP 409');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.proposals.all });
  });
});

describe('when the API answers 409 for a proposal that is on screen', () => {
  it.each(['approve', 'dismiss'] as const)(
    '%s waits for the proposal to refetch, so the card shows the settled state',
    async (kind) => {
      const proposals: Record<string, object> = {
        'p-1': { id: 'p-1', rootProposalId: 'p-1', revision: 1, status: 'pending' },
      };
      const http = makeHttp();
      http.get.mockImplementation(async (url: string) => proposals[url.split('/').pop() ?? '']);
      http.post.mockRejectedValue(makeHttpFetchError(409));
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);
      const { Wrapper, queryClient } = createWrapper();
      const { result } = renderHook(
        () => ({
          proposal: useProposal('p-1'),
          approve: useApproveProposal(),
          dismiss: useDismissProposal(),
        }),
        { wrapper: Wrapper }
      );
      await waitFor(() => expect(result.current.proposal.data?.status).toBe('pending'));

      // The proposal settled behind the card. Every read waits until the test releases it.
      proposals['p-1'] = { ...proposals['p-1'], status: 'no_action', decision: 'dismissed' };
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      http.get.mockImplementation(async (url: string) => {
        await gate;
        return proposals[url.split('/').pop() ?? ''];
      });
      const detailKey = queryKeys.proposals.detail('p-1');
      let isSettled = false;
      let statusWhenSettled: string | undefined;
      const decision = (
        kind === 'approve'
          ? result.current.approve.mutateAsync({ id: 'p-1', body: {} })
          : result.current.dismiss.mutateAsync({ id: 'p-1', body: { dismissReason: 'no_reason' } })
      ).catch(() => {
        isSettled = true;
        statusWhenSettled = queryClient.getQueryData<{ status: string }>(detailKey)?.status;
      });
      await waitFor(() => expect(http.get.mock.calls.length).toBeGreaterThan(1));

      expect(isSettled).toBe(false);
      expect(result.current.proposal.data?.status).toBe('pending');

      release();
      await act(async () => {
        await decision;
      });

      // The decision ends only after the refetch, so the cache already shows the settled state.
      expect(isSettled).toBe(true);
      expect(statusWhenSettled).toBe('no_action');
      await waitFor(() => expect(result.current.proposal.data?.status).toBe('no_action'));
    }
  );
});

describe('useIsApprovingProposal / useIsDecliningProposal', () => {
  it('is false for every proposal before any mutation has been called', () => {
    const { Wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({
        approving: useIsApprovingProposal('p-1', false),
        declining: useIsDecliningProposal('p-1', false),
      }),
      { wrapper: Wrapper }
    );

    expect(result.current.approving).toBe(false);
    expect(result.current.declining).toBe(false);
  });

  it('is true only for the proposal actually being approved, and settles back to false once a read shows the decision', async () => {
    const http = makeHttp();
    let resolvePost: (value: unknown) => void = () => {};
    http.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        })
    );
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result, rerender } = renderHook(
      ({ shown }) => ({
        approve: useApproveProposal(),
        isApprovingP1: useIsApprovingProposal('p-1', shown),
        isApprovingP2: useIsApprovingProposal('p-2', false),
        isDecliningP1: useIsDecliningProposal('p-1', shown),
      }),
      { wrapper: Wrapper, initialProps: { shown: false } }
    );

    let mutatePromise: Promise<unknown> = Promise.resolve();
    act(() => {
      mutatePromise = result.current.approve.mutateAsync({ id: 'p-1', body: {} });
    });

    await waitFor(() => expect(result.current.isApprovingP1).toBe(true));
    // Neither a different proposal nor a decline reads this approval.
    expect(result.current.isApprovingP2).toBe(false);
    expect(result.current.isDecliningP1).toBe(false);

    resolvePost({ id: 'p-1', status: 'approved' });
    await act(async () => {
      await mutatePromise;
    });

    // The request has ended, but no read shows the decision yet.
    expect(result.current.isApprovingP1).toBe(true);

    // The data of the row shows the decision.
    rerender({ shown: true });
    expect(result.current.isApprovingP1).toBe(false);
  });

  it('is true only for the proposal actually being declined, and settles back to false once a read shows the decision', async () => {
    const http = makeHttp();
    let resolvePost: (value: unknown) => void = () => {};
    http.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePost = resolve;
        })
    );
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result, rerender } = renderHook(
      ({ shown }) => ({
        dismiss: useDismissProposal(),
        isDecliningP1: useIsDecliningProposal('p-1', shown),
        isDecliningP2: useIsDecliningProposal('p-2', false),
        isApprovingP1: useIsApprovingProposal('p-1', shown),
      }),
      { wrapper: Wrapper, initialProps: { shown: false } }
    );

    let mutatePromise: Promise<unknown> = Promise.resolve();
    act(() => {
      mutatePromise = result.current.dismiss.mutateAsync({
        id: 'p-1',
        body: { dismissReason: 'no_reason' },
      });
    });

    await waitFor(() => expect(result.current.isDecliningP1).toBe(true));
    expect(result.current.isDecliningP2).toBe(false);
    expect(result.current.isApprovingP1).toBe(false);

    resolvePost({ id: 'p-1', status: 'dismissed' });
    await act(async () => {
      await mutatePromise;
    });

    expect(result.current.isDecliningP1).toBe(true);

    // The data of the row shows the decision.
    rerender({ shown: true });
    expect(result.current.isDecliningP1).toBe(false);
  });
});

describe('useReopenProposal', () => {
  it('refetches the chat of the conversation the reopen was noted in, without reading the proposal', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ proposalId: 'p-2', conversationId: 'conv-1' });
    http.get.mockResolvedValue({});
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useReopenProposal(), { wrapper: Wrapper });
    await result.current.mutateAsync({ id: 'p-1' });

    expect(http.get).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith(
      { queryKey: queryKeys.proposals.agentBuilderConversation('conv-1'), exact: true },
      { cancelRefetch: false }
    );
  });

  it('ends the unseen decision of the proposal, so a reopened proposal does not read as applying', async () => {
    const http = makeHttp();
    http.post.mockResolvedValue({ proposalId: 'p-2' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);
    inFlightDecisions.markUnseen('approve', 'p-1');

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useReopenProposal(), { wrapper: Wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 'p-1' });
    });

    expect(inFlightDecisions.hasUnseen('p-1')).toBe(false);
  });

  it('refetches the proposals when the proposal can no longer be reopened, before rejecting', async () => {
    const http = makeHttp();
    http.post.mockRejectedValue(makeHttpFetchError(409));
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useReopenProposal(), { wrapper: Wrapper });

    await expect(result.current.mutateAsync({ id: 'p-1' })).rejects.toThrow('HTTP 409');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.proposals.all });
  });

  it('keeps polling a lost reopen until the to-do links to its successor', async () => {
    jest.useFakeTimers();
    try {
      const http = makeHttp();
      http.post.mockRejectedValue(makeHttpFetchError(409));
      // Already approved and terminal before either reopen, so only the link shows the winner.
      const appliedTodo = {
        id: 'p-1',
        status: 'executed',
        decision: 'approved',
        category: 'todo',
      };
      http.get
        .mockResolvedValueOnce(appliedTodo)
        .mockResolvedValue({ ...appliedTodo, supersededBy: 'p-2' });
      useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
        typeof useKibana
      >);

      const { Wrapper, queryClient } = createWrapper();
      const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
      const { result } = renderHook(() => useReopenProposal(), { wrapper: Wrapper });

      await act(async () => {
        await expect(result.current.mutateAsync({ id: 'p-1' })).rejects.toThrow('HTTP 409');
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });

      expect(http.get).toHaveBeenCalledTimes(2);
      expect(invalidateSpy).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('useSettleDeclinedProposal', () => {
  it('reads as declining for that proposal only until its decision lands', async () => {
    const http = makeHttp();
    http.get.mockResolvedValueOnce({ decision: undefined }).mockResolvedValueOnce({
      decision: 'dismissed',
    });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(
      () => ({
        settle: useSettleDeclinedProposal(),
        isDecliningP1: useIsDecliningProposal('p-1', false),
        isDecliningP2: useIsDecliningProposal('p-2', false),
      }),
      { wrapper: Wrapper }
    );

    let settled: Promise<void> | undefined;
    act(() => {
      settled = result.current.settle('p-1');
    });

    await waitFor(() => expect(result.current.isDecliningP1).toBe(true));
    expect(result.current.isDecliningP2).toBe(false);

    await act(async () => {
      await settled;
    });

    await waitFor(() => expect(result.current.isDecliningP1).toBe(false));
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('keeps reading as declining until `afterDecision` ends, even after the decision lands', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);
    let finishRefresh!: () => void;
    const afterDecision = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        })
    );

    const { Wrapper, queryClient } = createWrapper();
    const { result } = renderHook(
      () => ({
        settle: useSettleDeclinedProposal(),
        isDeclining: useIsDecliningProposal('p-1', false),
      }),
      { wrapper: Wrapper }
    );

    let settled: Promise<void> | undefined;
    act(() => {
      settled = result.current.settle('p-1', queryClient, afterDecision);
    });

    await waitFor(() => expect(afterDecision).toHaveBeenCalledTimes(1));
    // The decision is recorded, but the refresh has not ended: the row must still read declining.
    expect(result.current.isDeclining).toBe(true);

    await act(async () => {
      finishRefresh();
      await settled;
    });

    await waitFor(() => expect(result.current.isDeclining).toBe(false));
  });

  it('shows the decline only on the client it was given, until the decision lands', async () => {
    let resolveDecision!: (value: { decision: string }) => void;
    const http = makeHttp();
    http.get.mockReturnValue(
      new Promise((resolve) => {
        resolveDecision = resolve;
      })
    );
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    // The caller (a flyout's status toggle) and the cards run in different clients.
    const caller = createWrapper();
    const cards = createWrapper();
    const { result: settleHook } = renderHook(() => useSettleDeclinedProposal(), {
      wrapper: caller.Wrapper,
    });
    const { result: onCallerClient } = renderHook(() => useIsDecliningProposal('p-1', false), {
      wrapper: caller.Wrapper,
    });
    const { result: onCardsClient } = renderHook(() => useIsDecliningProposal('p-1', false), {
      wrapper: cards.Wrapper,
    });

    let settled: Promise<void> | undefined;
    act(() => {
      settled = settleHook.current('p-1', cards.queryClient);
    });

    await waitFor(() => expect(onCardsClient.current).toBe(true));
    expect(onCallerClient.current).toBe(false);

    await act(async () => {
      resolveDecision({ decision: 'dismissed' });
      await settled;
    });

    await waitFor(() => expect(onCardsClient.current).toBe(false));
  });

  it('leaves nothing behind in the mutation cache once it settles', async () => {
    const http = makeHttp();
    http.get.mockResolvedValue({ decision: 'dismissed' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper, queryClient } = createWrapper();
    const { result } = renderHook(() => useSettleDeclinedProposal(), { wrapper: Wrapper });

    await act(async () => {
      await result.current('p-1');
    });

    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
  });
});

describe('a decision made in another QueryClient', () => {
  it('reads as approving and declining here until it ends', async () => {
    const releaseApprove: Array<() => void> = [];
    const http = makeHttp();
    http.post.mockImplementation(
      () => new Promise((resolve) => releaseApprove.push(() => resolve({ id: 'x-1' })))
    );
    http.get.mockResolvedValue({ decision: 'approved' });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    // Two hosts: the chat page and the investigation flyout.
    const chat = createWrapper();
    const flyout = createWrapper();
    const { result: chatApprove } = renderHook(() => useApproveProposal(), {
      wrapper: chat.Wrapper,
    });
    const { result: flyoutState, rerender: rerenderFlyout } = renderHook(
      ({ shown }) => ({
        approving: useIsApprovingProposal('x-1', shown),
        declining: useIsDecliningProposal('x-1', shown),
        otherApproving: useIsApprovingProposal('x-2', false),
      }),
      { wrapper: flyout.Wrapper, initialProps: { shown: false } }
    );
    expect(flyoutState.current).toEqual({
      approving: false,
      declining: false,
      otherApproving: false,
    });

    let approval: Promise<unknown> = Promise.resolve();
    act(() => {
      approval = chatApprove.current.mutateAsync({ id: 'x-1', body: {} });
    });
    await waitFor(() => expect(flyoutState.current.approving).toBe(true));
    expect(flyoutState.current.declining).toBe(false);
    expect(flyoutState.current.otherApproving).toBe(false);

    releaseApprove.forEach((release) => release());
    await act(async () => {
      await approval;
    });
    // The data of the flyout row shows the decision.
    rerenderFlyout({ shown: true });
    expect(flyoutState.current.approving).toBe(false);
  });
});

describe('a decision that one read shows and another read does not yet', () => {
  it('keeps the row approving and keeps polling the list until the list shows the decision', async () => {
    let listShowsDecision = false;
    let listReads = 0;
    const http = makeHttp();
    http.post.mockResolvedValue({ id: 'p-1', status: 'approved' });
    http.get.mockImplementation(async (url: string) => {
      // The by-id read is real time. The list is a search, so it can lag behind.
      if (url === `${PROPOSALS_INTERNAL_URL}/p-1`) {
        return { id: 'p-1', decision: 'approved', status: 'succeeded' };
      }
      listReads += 1;
      const proposal = listShowsDecision
        ? { id: 'p-1', decision: 'approved', status: 'succeeded' }
        : { id: 'p-1', status: 'pending' };
      return { proposals: [proposal], total: 1 };
    });
    useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<
      typeof useKibana
    >);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(
      () => {
        const list = useConversationProposals('conv-42');
        return {
          approve: useApproveProposal(),
          detail: useProposal('p-1'),
          list,
          approving: useIsApprovingProposal(
            'p-1',
            isDecisionShown(list.data?.pages[0]?.proposals[0])
          ),
        };
      },
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));

    await act(async () => {
      await result.current.approve.mutateAsync({ id: 'p-1', body: {} });
    });
    await waitFor(() => expect(result.current.detail.data?.decision).toBe('approved'));

    // The detail read shows the decision. The list still reads `pending`.
    const readsBefore = listReads;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(result.current.approving).toBe(true);
    expect(listReads).toBeGreaterThan(readsBefore + 1);

    listShowsDecision = true;
    await waitFor(() => expect(result.current.approving).toBe(false));
  });
});
