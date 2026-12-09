/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { LOCAL_INDICES, resolveIndices } from '../../common/indices';
import {
  REMOTE_CLUSTERS_STATUS_REFRESH_MS,
  useRemoteClustersStatus,
} from './use_remote_clusters_status';

const mockFetch = jest.fn();
const mockApiClient = { fetch: (...args: unknown[]) => mockFetch(...args) };
jest.mock('./use_api_client', () => ({ useApiClient: () => mockApiClient }));

const mockUseIndices = jest.fn();
jest.mock('./use_indices', () => ({ useIndices: () => mockUseIndices() }));

const UP = { name: 'eu-west', isConnected: true, hasSessionSummaries: true };
const DOWN = { name: 'eu-west', isConnected: false, hasSessionSummaries: null };

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  setVisibility('visible');
  mockUseIndices.mockReturnValue({ indices: resolveIndices(['eu-west']), isLoading: false });
  mockFetch.mockResolvedValue({ clusters: [UP] });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useRemoteClustersStatus', () => {
  it('reads the status of the clusters when the page opens', async () => {
    const { result } = renderHook(() => useRemoteClustersStatus());

    await waitFor(() => expect(result.current).toEqual([UP]));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('reads it again every minute, so a cluster that goes down later shows, and one that recovers clears', async () => {
    const { result } = renderHook(() => useRemoteClustersStatus());
    await waitFor(() => expect(result.current).toEqual([UP]));

    mockFetch.mockResolvedValue({ clusters: [DOWN] });
    await act(async () => {
      jest.advanceTimersByTime(REMOTE_CLUSTERS_STATUS_REFRESH_MS);
    });
    await waitFor(() => expect(result.current).toEqual([DOWN]));

    mockFetch.mockResolvedValue({ clusters: [UP] });
    await act(async () => {
      jest.advanceTimersByTime(REMOTE_CLUSTERS_STATUS_REFRESH_MS);
    });
    await waitFor(() => expect(result.current).toEqual([UP]));
  });

  it('does not read it while the page is out of view, and reads it when it comes back', async () => {
    renderHook(() => useRemoteClustersStatus());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    setVisibility('hidden');
    await act(async () => {
      jest.advanceTimersByTime(REMOTE_CLUSTERS_STATUS_REFRESH_MS * 3);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('reads it again when the selection changes', async () => {
    const { rerender } = renderHook(() => useRemoteClustersStatus());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    mockUseIndices.mockReturnValue({
      indices: resolveIndices(['eu-west', 'us-east']),
      isLoading: false,
    });
    rerender();

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('does not keep reading while only this cluster is searched', async () => {
    mockUseIndices.mockReturnValue({ indices: LOCAL_INDICES, isLoading: false });
    renderHook(() => useRemoteClustersStatus());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    await act(async () => {
      jest.advanceTimersByTime(REMOTE_CLUSTERS_STATUS_REFRESH_MS * 3);
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('has no clusters when the status can not be read', async () => {
    mockFetch.mockRejectedValue(new Error('Boom'));

    const { result } = renderHook(() => useRemoteClustersStatus());

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(result.current).toEqual([]);
  });
});
