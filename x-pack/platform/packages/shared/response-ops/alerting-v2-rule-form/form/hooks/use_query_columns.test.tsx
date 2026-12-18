/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import type { ISearchGeneric } from '@kbn/search-types';
import { getESQLQueryColumnsRaw } from '@kbn/esql-utils';
import { createQueryClientWrapper } from '../../query_client_test_utils';
import { useQueryColumns } from './use_query_columns';

jest.mock('@kbn/esql-utils');

const mockGetESQLQueryColumnsRaw = jest.mocked(getESQLQueryColumnsRaw);

const createMockSearch = () => jest.fn() as unknown as ISearchGeneric;

jest.setTimeout(20_000);

describe('useQueryColumns', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns empty columns when query is empty', async () => {
    const search = createMockSearch();
    const { result } = renderHook(
      () =>
        useQueryColumns({
          query: '',
          search,
        }),
      { wrapper: createQueryClientWrapper() }
    );

    expect(result.current.data).toEqual([]);
    expect(result.current.isLoading).toBe(true);
    expect(result.current.error).toBeNull();
    expect(mockGetESQLQueryColumnsRaw).not.toHaveBeenCalled();
  });

  it('fetches columns when query is provided', async () => {
    const mockColumns = [
      { name: 'host.name', type: 'keyword' },
      { name: 'count', type: 'long' },
    ];

    mockGetESQLQueryColumnsRaw.mockResolvedValue(mockColumns);
    const search = createMockSearch();

    const { result } = renderHook(
      () =>
        useQueryColumns({
          query: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
          search,
        }),
      { wrapper: createQueryClientWrapper() }
    );

    expect(result.current.isLoading).toBe(true);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.data).toEqual([
      { name: 'host.name', type: 'keyword' },
      { name: 'count', type: 'long' },
    ]);
    expect(result.current.error).toBeNull();
    expect(mockGetESQLQueryColumnsRaw).toHaveBeenCalledWith({
      esqlQuery: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
      search: expect.any(Function),
      signal: expect.any(AbortSignal),
      dropNullColumns: true,
    });
  });

  it('keeps the columns without values when asked not to drop them', async () => {
    mockGetESQLQueryColumnsRaw.mockResolvedValue([{ name: 'host.name', type: 'keyword' }]);

    const { result } = renderHook(
      () =>
        useQueryColumns({
          query: 'FROM logs-*',
          search: createMockSearch(),
          dropNullColumns: false,
        }),
      { wrapper: createQueryClientWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(mockGetESQLQueryColumnsRaw).toHaveBeenCalledWith(
      expect.objectContaining({ dropNullColumns: false })
    );
  });

  it('handles errors gracefully', async () => {
    const testError = new Error('Query parsing failed');
    mockGetESQLQueryColumnsRaw.mockRejectedValue(testError);
    const search = createMockSearch();

    const { result } = renderHook(
      () =>
        useQueryColumns({
          query: 'INVALID QUERY',
          search,
        }),
      { wrapper: createQueryClientWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.data).toEqual([]);
    expect(result.current.error).toEqual(testError);
  });

  it('refetches when query changes', async () => {
    const mockColumns = [{ name: 'test', type: 'keyword' }];
    mockGetESQLQueryColumnsRaw.mockResolvedValue(mockColumns);
    const search = createMockSearch();

    const { rerender } = renderHook(
      ({ query }) =>
        useQueryColumns({
          query,
          search,
        }),
      { initialProps: { query: 'FROM logs-* | LIMIT 10' }, wrapper: createQueryClientWrapper() }
    );

    // Change query to trigger refetch
    rerender({ query: 'FROM metrics-* | LIMIT 10' });

    await waitFor(() => {
      expect(mockGetESQLQueryColumnsRaw).toHaveBeenCalledTimes(2);
    });
  });

  it('maps raw columns to QueryColumn type', async () => {
    const mockRawColumns = [
      { name: 'field1', type: 'keyword', extra: 'ignored' },
      { name: 'field2', type: 'long', anotherExtra: 'also ignored' },
    ];

    mockGetESQLQueryColumnsRaw.mockResolvedValue(mockRawColumns as any);
    const search = createMockSearch();

    const { result } = renderHook(
      () =>
        useQueryColumns({
          query: 'FROM logs-* | LIMIT 10',
          search,
        }),
      { wrapper: createQueryClientWrapper() }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Should only include name and type
    expect(result.current.data).toEqual([
      { name: 'field1', type: 'keyword' },
      { name: 'field2', type: 'long' },
    ]);
  });
});
