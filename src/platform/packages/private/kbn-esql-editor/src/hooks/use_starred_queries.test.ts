/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook, waitFor, act } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { EsqlStarredQueriesService } from '../editor_footer/esql_starred_queries_service';
import { useStarredQueries } from './use_starred_queries';

jest.mock('../editor_footer/esql_starred_queries_service', () => ({
  EsqlStarredQueriesService: { initialize: jest.fn() },
}));

const mockInitialize = EsqlStarredQueriesService.initialize as jest.Mock;

const services = {
  http: {},
  userProfile: {},
  storage: {},
  usageCollection: undefined,
} as unknown as Parameters<typeof useStarredQueries>[0];

const createService = (starredQueries: string[]) => {
  const queries$ = new BehaviorSubject<string[]>(starredQueries);
  return {
    queries$,
    checkIfQueryIsStarred: jest.fn((query: string) => queries$.getValue().includes(query)),
  };
};

describe('useStarredQueries', () => {
  beforeEach(() => {
    mockInitialize.mockReset();
  });

  it('initializes the service with the Kibana services and exposes it', async () => {
    const service = createService([]);
    mockInitialize.mockResolvedValue(service);

    const { result } = renderHook(() => useStarredQueries({ ...services, trimmedQuery: 'FROM a' }));

    await waitFor(() => expect(result.current.starredQueriesService).toBe(service));
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockInitialize).toHaveBeenCalledWith({
      http: services.http,
      userProfile: services.userProfile,
      usageCollection: services.usageCollection,
      storage: services.storage,
    });
  });

  it('has no service and nothing starred when the service is not available', async () => {
    mockInitialize.mockResolvedValue(null);

    const { result } = renderHook(() => useStarredQueries({ ...services, trimmedQuery: 'FROM a' }));

    await waitFor(() => expect(mockInitialize).toHaveBeenCalled());
    expect(result.current.starredQueriesService).toBeNull();
    expect(result.current.isCurrentQueryStarred).toBe(false);
  });

  it('reports whether the current query is starred, following the query', async () => {
    mockInitialize.mockResolvedValue(createService(['FROM a']));

    const { result, rerender } = renderHook(
      ({ trimmedQuery }) => useStarredQueries({ ...services, trimmedQuery }),
      { initialProps: { trimmedQuery: 'FROM a' } }
    );

    await waitFor(() => expect(result.current.isCurrentQueryStarred).toBe(true));

    rerender({ trimmedQuery: 'FROM b' });
    await waitFor(() => expect(result.current.isCurrentQueryStarred).toBe(false));
  });

  it('updates when the starred queries change', async () => {
    const service = createService([]);
    mockInitialize.mockResolvedValue(service);

    const { result } = renderHook(() => useStarredQueries({ ...services, trimmedQuery: 'FROM a' }));

    await waitFor(() => expect(result.current.starredQueriesService).toBe(service));
    expect(result.current.isCurrentQueryStarred).toBe(false);

    act(() => service.queries$.next(['FROM a']));
    expect(result.current.isCurrentQueryStarred).toBe(true);

    act(() => service.queries$.next([]));
    expect(result.current.isCurrentQueryStarred).toBe(false);
  });

  it('never reports an empty query as starred', async () => {
    const service = createService(['']);
    mockInitialize.mockResolvedValue(service);

    const { result } = renderHook(() => useStarredQueries({ ...services, trimmedQuery: '' }));

    await waitFor(() => expect(result.current.starredQueriesService).toBe(service));
    expect(result.current.isCurrentQueryStarred).toBe(false);
  });
});
