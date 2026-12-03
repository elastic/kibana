/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { ALERTZERO_TRAILS_SUMMARY_URL, ALERTZERO_TRAILS_URL } from '@kbn/alertzero-common';
import type { TrailResolution } from '@kbn/alertzero-common';
import { queryKeys } from '../query_keys';
import { useTrailByAlert, useTrailByBatch, useTrails, useTrailSummary } from './use_trails_api';

jest.mock('@kbn/kibana-react-plugin/public', () => ({ useKibana: jest.fn() }));

const useKibanaMock = useKibana as jest.MockedFunction<typeof useKibana>;

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    logger: { log: () => null, warn: () => null, error: () => null },
  });
  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
  return { Wrapper, queryClient };
};

let http: { get: jest.Mock };

beforeEach(() => {
  http = { get: jest.fn() };
  useKibanaMock.mockReturnValue({ services: { http } } as unknown as ReturnType<typeof useKibana>);
});

describe('useTrails', () => {
  it('requests the list url with range, page and perPage', async () => {
    const response = { items: [], total: 0, page: 2, perPage: 20 };
    http.get.mockResolvedValue(response);
    const { Wrapper, queryClient } = createWrapper();

    const { result } = renderHook(() => useTrails({ range: '7d', page: 2, perPage: 20 }), {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(ALERTZERO_TRAILS_URL, {
      version: '1',
      query: { range: '7d', page: 2, perPage: 20 },
    });
    expect(queryClient.getQueryData(queryKeys.trails.list('7d', 2, 20))).toEqual(response);
  });

  it('keys the cache by every parameter', () => {
    const keys = [
      queryKeys.trails.list('24h', 1, 20),
      queryKeys.trails.list('7d', 1, 20),
      queryKeys.trails.list('24h', 2, 20),
      queryKeys.trails.list('24h', 1, 50),
      queryKeys.trails.list('24h', 1, 20, 'true_positive'),
      queryKeys.trails.list('24h', 1, 20, 'false_positive'),
      queryKeys.trails.list('24h', 1, 20, 'other'),
    ].map((key) => JSON.stringify(key));

    expect(new Set(keys).size).toBe(7);
  });

  it('sends the verdict with the request', async () => {
    http.get.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 10 });
    const { Wrapper } = createWrapper();

    const { result } = renderHook(
      () => useTrails({ range: '24h', verdict: 'false_positive', page: 1, perPage: 10 }),
      { wrapper: Wrapper }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(ALERTZERO_TRAILS_URL, {
      version: '1',
      query: { range: '24h', page: 1, perPage: 10, verdict: 'false_positive' },
    });
  });

  it('sends no verdict key without a verdict', async () => {
    http.get.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 20 });

    const { result } = renderHook(() => useTrails({ range: '24h', page: 1, perPage: 20 }), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get.mock.calls[0][1].query).not.toHaveProperty('verdict');
  });

  it('does not share a cache entry between two verdicts', async () => {
    const truePositives = { items: [], total: 1, page: 1, perPage: 20 };
    const falsePositives = { items: [], total: 2, page: 1, perPage: 20 };
    http.get.mockImplementation(async (_url: string, { query }: { query: { verdict?: string } }) =>
      query.verdict === 'true_positive' ? truePositives : falsePositives
    );
    const { Wrapper, queryClient } = createWrapper();

    const { result } = renderHook(
      () => ({
        tp: useTrails({ range: '24h', verdict: 'true_positive', page: 1, perPage: 20 }),
        fp: useTrails({ range: '24h', verdict: 'false_positive', page: 1, perPage: 20 }),
      }),
      { wrapper: Wrapper }
    );

    await waitFor(() =>
      expect(result.current.tp.isSuccess && result.current.fp.isSuccess).toBe(true)
    );
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(result.current.tp.data).toEqual(truePositives);
    expect(result.current.fp.data).toEqual(falsePositives);
    expect(queryClient.getQueryData(queryKeys.trails.list('24h', 1, 20, 'true_positive'))).toEqual(
      truePositives
    );
    expect(queryClient.getQueryData(queryKeys.trails.list('24h', 1, 20, 'false_positive'))).toEqual(
      falsePositives
    );
  });

  it('makes no request while disabled and requests once enabled', async () => {
    http.get.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 10 });
    const { Wrapper } = createWrapper();

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useTrails({ range: '24h', verdict: 'other', page: 1, perPage: 10, enabled }),
      { wrapper: Wrapper, initialProps: { enabled: false } }
    );

    expect(result.current.fetchStatus).toBe('idle');
    expect(http.get).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('requests by default, so a caller that passes no enabled keeps working', async () => {
    http.get.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 20 });

    const { result } = renderHook(() => useTrails({ range: '24h', page: 1, perPage: 20 }), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledTimes(1);
  });
});

describe('useTrailSummary', () => {
  it('requests the summary url with the range', async () => {
    http.get.mockResolvedValue({ range: '30d' });

    const { result } = renderHook(() => useTrailSummary('30d'), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(ALERTZERO_TRAILS_SUMMARY_URL, {
      version: '1',
      query: { range: '30d' },
    });
  });
});

describe('useTrailByBatch', () => {
  it('requests the batch url with the focus alert, encoding the id', async () => {
    http.get.mockResolvedValue({ kind: 'unavailable', reason: 'not_found' });

    const { result } = renderHook(() => useTrailByBatch('exec/1', 'alert-1'), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(`${ALERTZERO_TRAILS_URL}/batch/exec%2F1`, {
      version: '1',
      query: { focusAlertId: 'alert-1' },
    });
  });

  it('omits the focus alert when there is none', async () => {
    http.get.mockResolvedValue({ kind: 'unavailable', reason: 'not_found' });

    const { result } = renderHook(() => useTrailByBatch('exec-1'), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(`${ALERTZERO_TRAILS_URL}/batch/exec-1`, {
      version: '1',
      query: {},
    });
  });

  it('does not request without a batch execution id', () => {
    const { result } = renderHook(() => useTrailByBatch(undefined, 'alert-1'), {
      wrapper: createWrapper().Wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(http.get).not.toHaveBeenCalled();
  });
});

describe('useTrailByAlert', () => {
  it('requests the alert url', async () => {
    http.get.mockResolvedValue({ kind: 'unavailable', reason: 'not_triaged' });

    const { result } = renderHook(() => useTrailByAlert('alert-1'), {
      wrapper: createWrapper().Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(http.get).toHaveBeenCalledWith(`${ALERTZERO_TRAILS_URL}/alert/alert-1`, {
      version: '1',
    });
  });

  it('does not request without an alert id', () => {
    const { result } = renderHook(() => useTrailByAlert(undefined), {
      wrapper: createWrapper().Wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(http.get).not.toHaveBeenCalled();
  });
});

describe('polling', () => {
  const POLL_MS = 10_000;
  const MARGIN_MS = 1_000;

  const nodeOf = (status: string) => ({ id: 'n', type: 'alerts', status });
  const trailWith = (...statuses: string[]): TrailResolution =>
    ({
      kind: 'trail',
      trail: { batchExecutionId: 'b', nodes: statuses.map(nodeOf), edges: [] },
    }) as unknown as TrailResolution;
  const item = (batchExecutionId: string, status: string) => ({
    batchExecutionId,
    startedAt: '2026-11-20T10:00:00.000Z',
    status,
  });

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** Lets the first fetch settle, then runs `ms` of timers and the fetches they trigger. */
  const settle = async (isSettled: () => boolean) => {
    await waitFor(() => expect(isSettled()).toBe(true));
  };
  const advance = async (ms: number) => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  };

  describe.each<[string, (trail: TrailResolution) => void, () => unknown]>([
    [
      'useTrailByBatch',
      (resolution) => http.get.mockResolvedValue(resolution),
      () => renderHook(() => useTrailByBatch('exec-1'), { wrapper: createWrapper().Wrapper }),
    ],
    [
      'useTrailByAlert',
      (resolution) => http.get.mockResolvedValue(resolution),
      () => renderHook(() => useTrailByAlert('alert-1'), { wrapper: createWrapper().Wrapper }),
    ],
  ])('%s', (_name, respondWith, render) => {
    it.each([
      ['an in-progress node', trailWith('completed', 'in_progress')],
      ['a node that is not created yet', trailWith('completed', 'pending_creation')],
    ])('refetches every 10 s while the trail has %s', async (_case, resolution) => {
      respondWith(resolution);
      const { result } = render() as ReturnType<typeof renderHook<{ isSuccess: boolean }, unknown>>;
      await settle(() => result.current.isSuccess);
      expect(http.get).toHaveBeenCalledTimes(1);

      // `waitFor` moves the fake clock a little, so the 10 s are checked with a margin.
      await advance(POLL_MS - MARGIN_MS);
      expect(http.get).toHaveBeenCalledTimes(1);
      await advance(2 * MARGIN_MS);
      expect(http.get).toHaveBeenCalledTimes(2);
      await advance(POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(3);
    });

    it('stops polling once the trail has settled', async () => {
      http.get
        .mockResolvedValueOnce(trailWith('completed', 'in_progress'))
        .mockResolvedValue(trailWith('completed', 'completed'));
      const { result } = render() as ReturnType<typeof renderHook<{ isSuccess: boolean }, unknown>>;
      await settle(() => result.current.isSuccess);

      await advance(POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(2);
      await advance(5 * POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a settled trail', trailWith('completed', 'failed', 'skipped', 'unavailable')],
      [
        'an unavailable resolution',
        { kind: 'unavailable', reason: 'not_found' } as TrailResolution,
      ],
    ])('does not poll %s', async (_case, resolution) => {
      respondWith(resolution);
      const { result } = render() as ReturnType<typeof renderHook<{ isSuccess: boolean }, unknown>>;
      await settle(() => result.current.isSuccess);

      await advance(5 * POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('useTrails', () => {
    const renderList = () =>
      renderHook(() => useTrails({ range: '24h', page: 1, perPage: 20 }), {
        wrapper: createWrapper().Wrapper,
      });
    const listOf = (...items: Array<ReturnType<typeof item>>) => ({
      items,
      total: items.length,
      page: 1,
      perPage: 20,
    });

    it.each(['running', 'queued', 'pending', 'waiting', 'waiting_for_input'])(
      'refetches every 10 s while a row is %s',
      async (status) => {
        http.get.mockResolvedValue(listOf(item('a', 'completed'), item('b', status)));
        const { result } = renderList();
        await settle(() => result.current.isSuccess);
        expect(http.get).toHaveBeenCalledTimes(1);

        await advance(POLL_MS - MARGIN_MS);
        expect(http.get).toHaveBeenCalledTimes(1);
        await advance(2 * MARGIN_MS);
        expect(http.get).toHaveBeenCalledTimes(2);
      }
    );

    it('stops polling once no row is in progress', async () => {
      http.get
        .mockResolvedValueOnce(listOf(item('a', 'running')))
        .mockResolvedValue(listOf(item('a', 'completed')));
      const { result } = renderList();
      await settle(() => result.current.isSuccess);

      await advance(POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(2);
      await advance(5 * POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['rows that are all finished', listOf(item('a', 'completed'), item('b', 'failed'))],
      ['an empty page', listOf()],
      ['a status it does not know', listOf(item('a', 'something_new'))],
    ])('does not poll %s', async (_case, response) => {
      http.get.mockResolvedValue(response);
      const { result } = renderList();
      await settle(() => result.current.isSuccess);

      await advance(5 * POLL_MS);
      expect(http.get).toHaveBeenCalledTimes(1);
    });
  });
});
