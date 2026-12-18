/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { CROSS_PROJECT_INDICES, LOCAL_INDICES, resolveIndices } from '../../common/indices';
import { useIndices, useInvalidateIndices } from './use_indices';

const mockFetch = jest.fn();

jest.mock('@kbn/server-route-repository-client', () => ({
  createRepositoryClient: () => ({ fetch: mockFetch }),
}));

let mockHttp: object;
jest.mock('./use_kibana_services', () => ({
  useKibanaServices: () => ({ http: mockHttp }),
}));

const settingsResponse = (
  settings: { useAllRemoteClusters: boolean; selectedRemoteClusters: string[] },
  remoteClusters: Array<{ name: string; isConnected: boolean }> = [],
  isCrossProjectSearch = false
) => ({ settings, remoteClusters, isCrossProjectSearch });

describe('useIndices', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    // A new client per test, as the indices are kept per client.
    mockHttp = {};
  });

  it('is this cluster alone while loading, then the selected clusters this cluster has', async () => {
    mockFetch.mockResolvedValue(
      settingsResponse(
        { useAllRemoteClusters: false, selectedRemoteClusters: ['eu', 'us', 'gone'] },
        [
          { name: 'eu', isConnected: true },
          { name: 'us', isConnected: false },
        ]
      )
    );

    const { result } = renderHook(() => useIndices());
    expect(result.current).toEqual({
      indices: LOCAL_INDICES,
      isLoading: true,
      isCrossProjectSearch: false,
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    // A cluster that reads as not connected stays, and one that was removed does not.
    expect(result.current.indices).toEqual(resolveIndices(['eu', 'us']));
  });

  it('searches this project alone under cross-project search, whatever the settings select', async () => {
    mockFetch.mockResolvedValue(
      settingsResponse(
        { useAllRemoteClusters: true, selectedRemoteClusters: ['eu'] },
        [{ name: 'eu', isConnected: true }],
        true
      )
    );

    const { result } = renderHook(() => useIndices());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.indices).toBe(CROSS_PROJECT_INDICES);
    expect(result.current.isCrossProjectSearch).toBe(true);
  });

  it('searches every remote cluster with a wildcard when all are used', async () => {
    mockFetch.mockResolvedValue(
      settingsResponse({ useAllRemoteClusters: true, selectedRemoteClusters: [] })
    );

    const { result } = renderHook(() => useIndices());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.indices).toEqual(resolveIndices(['*']));
  });

  it('stays on this cluster when the settings cannot be read', async () => {
    mockFetch.mockRejectedValue(new Error('forbidden'));

    const { result } = renderHook(() => useIndices());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.indices).toBe(LOCAL_INDICES);
  });

  it('reads the settings once for every component', async () => {
    mockFetch.mockResolvedValue(
      settingsResponse({ useAllRemoteClusters: false, selectedRemoteClusters: [] })
    );

    const first = renderHook(() => useIndices());
    const second = renderHook(() => useIndices());

    await waitFor(() => expect(first.result.current.isLoading).toBe(false));
    expect(second.result.current.isLoading).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reads the settings again when invalidated, for every component', async () => {
    mockFetch.mockResolvedValueOnce(
      settingsResponse({ useAllRemoteClusters: false, selectedRemoteClusters: [] })
    );
    const { result } = renderHook(() => ({
      indices: useIndices(),
      invalidate: useInvalidateIndices(),
    }));
    await waitFor(() => expect(result.current.indices.isLoading).toBe(false));
    expect(result.current.indices.indices).toBe(LOCAL_INDICES);

    mockFetch.mockResolvedValueOnce(
      settingsResponse({ useAllRemoteClusters: true, selectedRemoteClusters: [] })
    );
    await act(async () => {
      await result.current.invalidate();
    });

    expect(result.current.indices.indices).toEqual(resolveIndices(['*']));
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
