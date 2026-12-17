/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import type { ListKiTypeCountsResponse } from '../../../common/http_api/knowledge_indicators';
import { contextEngineQueryKeys } from './query_keys';
import { useKiTypeCounts } from './use_ki_type_counts';

const mockHttp = { get: jest.fn() } satisfies Pick<HttpStart, 'get'>;
const mockUseKibana = jest.fn(() => ({
  services: { http: mockHttp },
}));

jest.mock('./use_kibana', () => ({
  useKibana: () => mockUseKibana(),
}));

jest.mock('../api/knowledge_indicators', () => ({
  listKiTypeCounts: jest.fn(),
}));

const { listKiTypeCounts: mockListKiTypeCounts } = jest.requireMock('../api/knowledge_indicators');

const successResponse: ListKiTypeCountsResponse = {
  types: [{ type: 'fact.a', count: 1 }],
  truncated: false,
  total: 1,
  untyped: 0,
};

type UseKiTypeCountsArgs = Parameters<typeof useKiTypeCounts>[0];

const renderUseKiTypeCounts = (initialArgs: UseKiTypeCountsArgs) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);

  return {
    ...renderHook((args: UseKiTypeCountsArgs) => useKiTypeCounts(args), {
      wrapper,
      initialProps: initialArgs,
    }),
    queryClient,
  };
};

describe('useKiTypeCounts', () => {
  beforeEach(() => {
    mockListKiTypeCounts.mockResolvedValue(successResponse);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('calls listKiTypeCounts with http, aiIndexId, types, and an AbortSignal', async () => {
    const types = ['fact.*', 'entity.*'] as const;
    const { result } = renderUseKiTypeCounts({ aiIndexId: 'my-ai-index', types });

    await waitFor(() => {
      expect(result.current.data).toEqual(successResponse);
    });

    expect(mockListKiTypeCounts).toHaveBeenCalledWith(mockHttp, {
      aiIndexId: 'my-ai-index',
      types,
      signal: expect.any(AbortSignal),
    });
  });

  it('omits types when types are undefined or empty', async () => {
    renderUseKiTypeCounts({ aiIndexId: 'my-ai-index' });
    await waitFor(() => {
      expect(mockListKiTypeCounts).toHaveBeenCalled();
    });
    expect(mockListKiTypeCounts).toHaveBeenCalledWith(mockHttp, {
      aiIndexId: 'my-ai-index',
      signal: expect.any(AbortSignal),
    });
    expect(mockListKiTypeCounts.mock.calls[0][1]).not.toHaveProperty('types');

    mockListKiTypeCounts.mockClear();
    renderUseKiTypeCounts({ aiIndexId: 'my-ai-index', types: [] });
    await waitFor(() => {
      expect(mockListKiTypeCounts).toHaveBeenCalled();
    });
    expect(mockListKiTypeCounts.mock.calls[0][1]).not.toHaveProperty('types');
  });

  it('surfaces errors from listKiTypeCounts', async () => {
    const requestError = new Error('type counts failed');
    mockListKiTypeCounts.mockRejectedValue(requestError);

    const { result } = renderUseKiTypeCounts({ aiIndexId: 'my-ai-index', types: ['fact.*'] });

    await waitFor(() => {
      expect(result.current.error).toBe(requestError);
    });
  });

  it('uses types in the query key and refetches when types change', async () => {
    const { result, rerender } = renderUseKiTypeCounts({
      aiIndexId: 'my-ai-index',
      types: ['fact.*'],
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(successResponse);
    });

    expect(mockListKiTypeCounts).toHaveBeenCalledTimes(1);

    rerender({ aiIndexId: 'my-ai-index', types: ['entity.*'] as const });

    await waitFor(() => {
      expect(mockListKiTypeCounts).toHaveBeenCalledTimes(2);
    });

    expect(contextEngineQueryKeys.aiIndex.kiTypeCounts('my-ai-index', ['fact.*'])).toEqual([
      'context_engine',
      'ai_index',
      'my-ai-index',
      'list_ki',
      '_type_counts',
      ['fact.*'],
      '',
      '',
    ]);
    expect(contextEngineQueryKeys.aiIndex.kiTypeCounts('my-ai-index', ['entity.*'])).toEqual([
      'context_engine',
      'ai_index',
      'my-ai-index',
      'list_ki',
      '_type_counts',
      ['entity.*'],
      '',
      '',
    ]);
  });

  it('passes the status and search filters and refetches when they change', async () => {
    const { result, rerender } = renderUseKiTypeCounts({
      aiIndexId: 'my-ai-index',
      status: ['active'],
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(successResponse);
    });
    expect(mockListKiTypeCounts).toHaveBeenLastCalledWith(mockHttp, {
      aiIndexId: 'my-ai-index',
      status: ['active'],
      signal: expect.any(AbortSignal),
    });

    rerender({ aiIndexId: 'my-ai-index', status: ['active'], query: 'cluster' });

    await waitFor(() => {
      expect(mockListKiTypeCounts).toHaveBeenCalledTimes(2);
    });
    expect(mockListKiTypeCounts).toHaveBeenLastCalledWith(mockHttp, {
      aiIndexId: 'my-ai-index',
      status: ['active'],
      query: 'cluster',
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps the previous counts while new filters load, when asked to', async () => {
    const { result, rerender } = renderUseKiTypeCounts({
      aiIndexId: 'my-ai-index',
      keepPreviousData: true,
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(successResponse);
    });

    mockListKiTypeCounts.mockReturnValue(new Promise(() => {}));
    rerender({ aiIndexId: 'my-ai-index', keepPreviousData: true, query: 'cluster' });

    expect(result.current.data).toEqual(successResponse);
    expect(result.current.isPreviousData).toBe(true);
  });
});
