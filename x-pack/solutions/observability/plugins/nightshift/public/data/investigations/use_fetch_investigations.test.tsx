/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  getInvestigationsNextPageParam,
  INVESTIGATIONS_PAGE_SIZE,
  splitInvestigationsByState,
  useFetchAllInvestigations,
  useFetchInvestigations,
} from './use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';

jest.mock('../../hooks/use_kibana');

const mockUseKibana = useKibana as jest.Mock;
const httpGet = jest.fn();

const page = (pageNumber: number, total: number) => ({
  results: [],
  pagination: { page: pageNumber, per_page: INVESTIGATIONS_PAGE_SIZE, total },
});

const investigation = (id: string, inProgress: boolean): InvestigationSummary => ({
  id,
  title: `${id} investigation`,
  title_pending: false,
  created_at: '2026-09-11T09:00:00.000Z',
  updated_at: '2026-09-11T09:00:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open' },
  in_progress: inProgress,
  subjects: [],
});

const createWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe('getInvestigationsNextPageParam', () => {
  it('asks for the next page while the list has more', () => {
    expect(getInvestigationsNextPageParam(page(1, 25))).toBe(2);
    expect(getInvestigationsNextPageParam(page(9, 25))).toBeUndefined();
  });

  it('stops at the furthest page the shared list API reaches', () => {
    // Cap is MAX_SHARED_INVESTIGATIONS (1000); with page size 3 that is page 332 → 333.
    expect(getInvestigationsNextPageParam(page(332, 1000))).toBe(333);
    expect(getInvestigationsNextPageParam(page(333, 1000))).toBeUndefined();
  });
});

describe('useFetchInvestigations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: { http: { get: httpGet }, agenticInvestigations: {} },
    });
    httpGet.mockResolvedValue({
      results: [investigation('running', true), investigation('done', false)],
      pagination: { page: 1, per_page: INVESTIGATIONS_PAGE_SIZE, total: 12 },
    });
  });

  it('asks for the newest running investigations only', async () => {
    const { result } = renderHook(() => useFetchInvestigations({ inProgress: true }), {
      wrapper: createWrapper(),
    });

    await waitFor(() =>
      expect(result.current.investigations.map(({ id }) => id)).toEqual(['running', 'done'])
    );
    expect(result.current.total).toBe(2);
    expect(result.current.matchTotal).toBe(12);
    expect(result.current.hasMore).toBe(false);
    expect(httpGet).toHaveBeenCalledWith(
      '/internal/investigations/investigations',
      expect.objectContaining({
        query: {
          sort_field: 'updated_at',
          sort_order: 'desc',
          in_progress: true,
          page: 1,
          per_page: 20,
          status: 'open',
        },
      })
    );
  });

  it('keeps open and closed results separate when the status filter changes', async () => {
    const open = investigation('open', false);
    const closed: InvestigationSummary = {
      ...investigation('closed', false),
      metadata: { status: 'closed' },
    };
    httpGet.mockImplementation((_url, { query: { status } }) =>
      Promise.resolve({
        results: [status === 'closed' ? closed : open],
        pagination: { page: 1, per_page: INVESTIGATIONS_PAGE_SIZE, total: 1 },
      })
    );
    const { result, rerender } = renderHook(
      ({ status }: { status: 'open' | 'closed' }) =>
        useFetchInvestigations({ inProgress: false, status }),
      { initialProps: { status: 'open' }, wrapper: createWrapper() }
    );

    await waitFor(() => expect(result.current.investigations).toEqual([open]));
    rerender({ status: 'closed' });
    await waitFor(() => expect(result.current.investigations).toEqual([closed]));
    rerender({ status: 'open' });
    await waitFor(() => expect(result.current.investigations).toEqual([open]));
  });

  it('leaves running investigations out of the severity sections', async () => {
    const { result } = renderHook(
      () => useFetchInvestigations({ inProgress: false, severities: ['high'] }),
      { wrapper: createWrapper() }
    );

    await waitFor(() =>
      expect(result.current.investigations.map(({ id }) => id)).toEqual(['running', 'done'])
    );
    expect(result.current.total).toBe(12);
    expect(httpGet).toHaveBeenCalledWith(
      '/internal/investigations/investigations',
      expect.objectContaining({
        query: {
          sort_field: 'updated_at',
          sort_order: 'desc',
          in_progress: false,
          status: 'open',
          page: 1,
          per_page: INVESTIGATIONS_PAGE_SIZE,
          severity: ['high'],
        },
      })
    );
  });
});

describe('splitInvestigationsByState', () => {
  it('splits into in progress, open and closed in list order; closed wins over the flag', () => {
    const closed = (id: string, inProgress = false): InvestigationSummary => ({
      ...investigation(id, inProgress),
      metadata: { status: 'closed' },
    });
    const groups = splitInvestigationsByState([
      investigation('busy', true),
      closed('done-1'),
      investigation('idle', false),
      closed('done-flagged', true),
      investigation('busy-2', true),
    ]);
    expect(groups.inProgress.map(({ id }) => id)).toEqual(['busy', 'busy-2']);
    expect(groups.open.map(({ id }) => id)).toEqual(['idle']);
    expect(groups.closed.map(({ id }) => id)).toEqual(['done-1', 'done-flagged']);
  });
});

describe('useFetchAllInvestigations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseKibana.mockReturnValue({
      services: { http: { get: httpGet }, agenticInvestigations: {} },
    });
  });

  it('makes one request without status or in_progress and splits the result', async () => {
    const closed: InvestigationSummary = {
      ...investigation('done', false),
      metadata: { status: 'closed' },
    };
    httpGet.mockResolvedValue({
      results: [investigation('running', true), investigation('idle', false), closed],
      pagination: { page: 1, per_page: 100, total: 3 },
    });
    const { result } = renderHook(() => useFetchAllInvestigations({ perPage: 100 }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.investigations).toHaveLength(3));
    expect(result.current.inProgress.map(({ id }) => id)).toEqual(['running']);
    expect(result.current.open.map(({ id }) => id)).toEqual(['idle']);
    expect(result.current.closed.map(({ id }) => id)).toEqual(['done']);
    expect(httpGet).toHaveBeenCalledTimes(1);
    expect(httpGet).toHaveBeenCalledWith(
      '/internal/investigations/investigations',
      expect.objectContaining({
        query: { sort_field: 'updated_at', sort_order: 'desc', page: 1, per_page: 100 },
      })
    );
  });
});
