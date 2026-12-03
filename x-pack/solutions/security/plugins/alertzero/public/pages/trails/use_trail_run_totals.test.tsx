/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { TrailListResponse, TrailRange, TrailRunGroup } from '@kbn/alertzero-common';
import { queryKeys } from '../../query_keys';
import { useTrailRunTotals } from './use_trail_run_totals';

const createClient = () =>
  new QueryClient({ logger: { log: () => null, warn: () => null, error: () => null } });

const wrapperFor =
  (client: QueryClient): React.FC<{ children: React.ReactNode }> =>
  ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

const response = (overrides: Partial<TrailListResponse> = {}): TrailListResponse => ({
  items: [],
  total: 0,
  page: 1,
  perPage: 20,
  verdictTotals: { true_positive: 3, false_positive: 2, other: 1 },
  ...overrides,
});

interface ListOptions {
  range?: TrailRange;
  page?: number;
  verdict?: TrailRunGroup;
  updatedAt?: number;
}

const setList = (
  client: QueryClient,
  { range = '24h', page = 1, verdict = 'true_positive', updatedAt = 1000 }: ListOptions,
  data: TrailListResponse
) => client.setQueryData(queryKeys.trails.list(range, page, 20, verdict), data, { updatedAt });

describe('useTrailRunTotals', () => {
  it('has no totals before any list has loaded', () => {
    const { result } = renderHook(() => useTrailRunTotals('24h'), {
      wrapper: wrapperFor(createClient()),
    });

    expect(result.current).toEqual({ verdictTotals: undefined, truncated: false });
  });

  it('reads the totals of a loaded list of the range', () => {
    const client = createClient();
    setList(client, {}, response());

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.verdictTotals).toEqual({ true_positive: 3, false_positive: 2, other: 1 });
    expect(result.current.truncated).toBe(false);
  });

  it('reads the totals from a list of any group or page', () => {
    const client = createClient();
    setList(client, { verdict: 'false_positive', page: 4 }, response());

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.verdictTotals?.other).toBe(1);
  });

  it('ignores the lists of another range', () => {
    const client = createClient();
    setList(client, { range: '7d' }, response());

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.verdictTotals).toBeUndefined();
  });

  it('ignores a response without totals', () => {
    const client = createClient();
    setList(client, {}, response({ verdictTotals: undefined }));

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.verdictTotals).toBeUndefined();
  });

  it('takes the most recently updated list', () => {
    const client = createClient();
    setList(
      client,
      { verdict: 'true_positive', updatedAt: 2000 },
      response({ verdictTotals: { true_positive: 9, false_positive: 9, other: 9 } })
    );
    setList(client, { verdict: 'false_positive', updatedAt: 1000 }, response());

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.verdictTotals?.true_positive).toBe(9);
  });

  it('reports a truncated list', () => {
    const client = createClient();
    setList(client, {}, response({ truncated: true }));

    const { result } = renderHook(() => useTrailRunTotals('24h'), { wrapper: wrapperFor(client) });

    expect(result.current.truncated).toBe(true);
  });

  it('updates when a list loads or the range changes', () => {
    const client = createClient();
    const { result, rerender } = renderHook(({ range }) => useTrailRunTotals(range), {
      wrapper: wrapperFor(client),
      initialProps: { range: '24h' as TrailRange },
    });
    expect(result.current.verdictTotals).toBeUndefined();

    act(() => {
      setList(client, {}, response());
    });
    expect(result.current.verdictTotals?.true_positive).toBe(3);

    rerender({ range: '7d' });
    expect(result.current.verdictTotals).toBeUndefined();
  });
});
