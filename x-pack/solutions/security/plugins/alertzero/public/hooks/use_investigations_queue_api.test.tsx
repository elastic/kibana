/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { ListInvestigationsResponse } from '@kbn/agentic-investigations-plugin/common';
import type {
  InvestigationFacets,
  InvestigationsHistogram,
} from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import {
  DEFAULT_QUEUE_STATE,
  pickFilters,
  type QueueState,
} from '../pages/investigations/queue_state';
import { queryKeys } from '../query_keys';
import {
  useInvestigationFacets,
  useInvestigationsHistogram,
  useListInvestigations,
  useSetInvestigationSeverity,
} from './use_investigations_queue_api';

const LIST_URL = '/internal/investigations/investigations';
const FACETS_URL = '/internal/investigations/investigations/_facets';
const HISTOGRAM_URL = '/internal/investigations/investigations/_histogram';

const LIST_RESPONSE: ListInvestigationsResponse = {
  results: [],
  pagination: { total: 0, page: 1, per_page: 10 },
};

const FACETS_RESPONSE: InvestigationFacets = {
  total: 0,
  status: { open: 0, in_progress: 0, closed: 0 },
  severity: { low: 0, medium: 0, high: 0, critical: 0, none: 0 },
  assignee: {},
  proposal_category: {},
  has_pending_proposal: { yes: 0, no: 0 },
  entity: {},
};

const setup = () => {
  const core = coreMock.createStart();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper: React.FC<React.PropsWithChildren<{}>> = ({ children }) => (
    <KibanaContextProvider services={core}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </KibanaContextProvider>
  );
  return { http: core.http, queryClient, wrapper };
};

const stateWith = (overrides: Partial<QueueState>): QueueState => ({
  ...DEFAULT_QUEUE_STATE,
  ...overrides,
});

describe('useListInvestigations', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z'), doNotFake: ['nextTick'] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('requests the default queue: open, last 7 days, last updated first', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue(LIST_RESPONSE);

    const { result } = renderHook(() => useListInvestigations({ ...DEFAULT_QUEUE_STATE }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledTimes(1);
    const [url, options] = http.get.mock.calls[0] as unknown as [
      string,
      { version: string; query: object },
    ];
    expect(url).toBe(LIST_URL);
    expect(options.version).toBe('1');
    expect(JSON.parse(JSON.stringify(options.query))).toEqual({
      status: ['open'],
      created_after: '2026-06-08T12:00:00.000Z',
      sort_field: 'updated_at',
      sort_order: 'desc',
      page: 1,
      per_page: 10,
    });
    expect(result.current.data).toEqual(LIST_RESPONSE);
  });

  it('sends the filters, resolving me to the viewing user', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue(LIST_RESPONSE);

    const state = stateWith({
      query: 'phish',
      status: ['in_progress'],
      severity: ['high'],
      assignee: ['me', 'none'],
      hasPendingProposal: true,
      proposalCategory: ['respond'],
      entity: ['host-7', 'jdoe'],
      page: 2,
      perPage: 25,
    });
    const { result } = renderHook(() => useListInvestigations(state, { currentUserUid: 'u_1' }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(
      LIST_URL,
      expect.objectContaining({
        query: expect.objectContaining({
          query: 'phish',
          status: ['open'],
          in_progress: true,
          severity: ['high'],
          assignee: ['u_1', 'none'],
          has_pending_proposal: true,
          proposal_category: ['respond'],
          entity: ['host-7', 'jdoe'],
          page: 2,
          per_page: 25,
        }),
      })
    );
  });

  it('does not request while disabled', () => {
    const { http, wrapper } = setup();

    renderHook(() => useListInvestigations({ ...DEFAULT_QUEUE_STATE }, { enabled: false }), {
      wrapper,
    });

    expect(http.get).not.toHaveBeenCalled();
  });

  it('is refetched by an invalidation of the queue root', async () => {
    const { http, queryClient, wrapper } = setup();
    http.get.mockResolvedValue(LIST_RESPONSE);

    const { result } = renderHook(() => useListInvestigations({ ...DEFAULT_QUEUE_STATE }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.investigationsQueue.all }));

    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('surfaces a request the server rejects, without retrying it', async () => {
    const { http, wrapper } = setup();
    // A 4xx is not transient, so the hook's retry policy gives up at once.
    http.get.mockRejectedValue(
      Object.assign(new Error('Forbidden'), {
        name: 'HttpFetchError',
        request: {},
        response: { status: 403 },
      })
    );

    const { result } = renderHook(() => useListInvestigations({ ...DEFAULT_QUEUE_STATE }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(http.get).toHaveBeenCalledTimes(1);
  });
});

describe('useInvestigationFacets', () => {
  it('requests the facets with the filters and no sort or paging', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue(FACETS_RESPONSE);

    const filters = pickFilters(stateWith({ severity: ['critical'], assignee: ['me'], page: 3 }));
    const { result } = renderHook(
      () => useInvestigationFacets(filters, { currentUserUid: 'u_1' }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url, options] = http.get.mock.calls[0] as unknown as [
      string,
      { version: string; query: object },
    ];
    expect(url).toBe(FACETS_URL);
    expect(options.version).toBe('1');
    expect(options.query).toMatchObject({ severity: ['critical'], assignee: ['u_1'] });
    expect(Object.keys(options.query)).toEqual(
      expect.not.arrayContaining(['sort_field', 'sort_order', 'page', 'per_page'])
    );
    expect(result.current.data).toEqual(FACETS_RESPONSE);
  });
});

describe('useInvestigationsHistogram', () => {
  const HISTOGRAM_RESPONSE: InvestigationsHistogram = {
    from: '2026-06-14T12:00:00.000Z',
    to: '2026-06-15T12:00:00.000Z',
    buckets: [],
    max: 0,
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z'), doNotFake: ['nextTick'] });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('requests the counts with the filters, in 48 buckets for the default range', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue(HISTOGRAM_RESPONSE);

    const filters = pickFilters(stateWith({ severity: ['critical'], assignee: ['me'], page: 3 }));
    const { result } = renderHook(
      () => useInvestigationsHistogram(filters, { currentUserUid: 'u_1' }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url, options] = http.get.mock.calls[0] as unknown as [
      string,
      { version: string; query: object },
    ];
    expect(url).toBe(HISTOGRAM_URL);
    expect(options.version).toBe('1');
    expect(options.query).toMatchObject({
      status: ['open'],
      severity: ['critical'],
      assignee: ['u_1'],
      created_after: '2026-06-08T12:00:00.000Z',
      buckets: 48,
    });
    expect(Object.keys(options.query)).toEqual(
      expect.not.arrayContaining(['sort_field', 'sort_order', 'page', 'per_page'])
    );
  });

  it('asks for one bucket per hour for a range of up to two days', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue(HISTOGRAM_RESPONSE);

    const filters = pickFilters(stateWith({ createdFrom: 'now-24h' }));
    const { result } = renderHook(() => useInvestigationsHistogram(filters), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [, options] = http.get.mock.calls[0] as unknown as [string, { query: object }];
    expect(options.query).toMatchObject({ buckets: 24 });
  });
});

describe('useSetInvestigationSeverity', () => {
  it('puts the severity on the investigation, encoding its id', async () => {
    const { http, wrapper } = setup();
    http.put.mockResolvedValue({});

    const { result } = renderHook(() => useSetInvestigationSeverity(), { wrapper });
    await act(() => result.current.mutateAsync({ investigationId: 'a/b', severity: 'critical' }));

    expect(http.put).toHaveBeenCalledWith(`${LIST_URL}/a%2Fb/severity`, {
      version: '1',
      body: JSON.stringify({ severity: 'critical' }),
    });
  });
});
