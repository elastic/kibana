/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useEntityAnalyticsRoutes } from '../../../../../entity_analytics/api/api';
import { useGenericEntityCriticality } from './use_generic_entity_criticality';

jest.mock('../../../../../entity_analytics/api/api');

const QUERY_KEY = ['generic-entity-asset-criticality', 'entity.id', 'entity-1'];

const mockFetchAssetCriticality = jest.fn();
const mockCreateAssetCriticality = jest.fn();
const mockDeleteAssetCriticality = jest.fn();

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    logger: { log: () => {}, warn: () => {}, error: () => {} },
  });

const renderCriticalityHook = (
  queryClient: QueryClient = createQueryClient(),
  enabled: boolean | undefined = true
) =>
  renderHook(
    () => useGenericEntityCriticality({ idField: 'entity.id', idValue: 'entity-1', enabled }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    }
  );

describe('useGenericEntityCriticality', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useEntityAnalyticsRoutes).mockReturnValue({
      fetchAssetCriticality: mockFetchAssetCriticality,
      createAssetCriticality: mockCreateAssetCriticality,
      deleteAssetCriticality: mockDeleteAssetCriticality,
    } as unknown as ReturnType<typeof useEntityAnalyticsRoutes>);
    mockFetchAssetCriticality.mockResolvedValue({ criticality_level: 'high_impact' });
  });

  describe('getAssetCriticality', () => {
    it('fetches the asset criticality of the entity', async () => {
      const { result } = renderCriticalityHook();

      await waitFor(() => expect(result.current.getAssetCriticality.isSuccess).toBe(true));
      expect(mockFetchAssetCriticality).toHaveBeenCalledWith({
        idField: 'entity.id',
        idValue: 'entity-1',
      });
      expect(result.current.getAssetCriticality.data).toEqual({
        criticality_level: 'high_impact',
      });
    });

    it('does not fetch when disabled', () => {
      const { result } = renderCriticalityHook(createQueryClient(), false);

      expect(mockFetchAssetCriticality).not.toHaveBeenCalled();
      expect(result.current.getAssetCriticality.data).toBeUndefined();
    });

    it('does not retry a failed fetch', async () => {
      mockFetchAssetCriticality.mockRejectedValue(new Error('not found'));
      const queryClient = new QueryClient({
        logger: { log: () => {}, warn: () => {}, error: () => {} },
      });
      const { result } = renderCriticalityHook(queryClient);

      await waitFor(() => expect(result.current.getAssetCriticality.isError).toBe(true));
      expect(mockFetchAssetCriticality).toHaveBeenCalledTimes(1);
    });
  });

  describe('assignAssetCriticality', () => {
    it('deletes the asset criticality when assigning "unassigned"', async () => {
      mockDeleteAssetCriticality.mockResolvedValue({ deleted: true });
      const { result } = renderCriticalityHook();

      await act(() =>
        result.current.assignAssetCriticality.mutateAsync({
          idField: 'entity.id',
          idValue: 'entity-1',
          criticalityLevel: 'unassigned',
        })
      );

      expect(mockDeleteAssetCriticality).toHaveBeenCalledWith({
        idField: 'entity.id',
        idValue: 'entity-1',
        refresh: 'wait_for',
      });
      expect(mockCreateAssetCriticality).not.toHaveBeenCalled();
    });

    it('creates the asset criticality for any other level and refetches it', async () => {
      mockCreateAssetCriticality.mockResolvedValue({ criticality_level: 'low_impact' });
      const { result } = renderCriticalityHook();
      await waitFor(() => expect(result.current.getAssetCriticality.isSuccess).toBe(true));
      expect(mockFetchAssetCriticality).toHaveBeenCalledTimes(1);

      await act(() =>
        result.current.assignAssetCriticality.mutateAsync({
          idField: 'entity.id',
          idValue: 'entity-1',
          criticalityLevel: 'low_impact',
        })
      );

      expect(mockCreateAssetCriticality).toHaveBeenCalledWith({
        idField: 'entity.id',
        idValue: 'entity-1',
        criticalityLevel: 'low_impact',
        refresh: 'wait_for',
      });
      expect(mockDeleteAssetCriticality).not.toHaveBeenCalled();
      // onSuccess invalidates the query, which refetches it
      await waitFor(() => expect(mockFetchAssetCriticality).toHaveBeenCalledTimes(2));
    });

    it('optimistically sets the new level in the cache while the request is pending', async () => {
      const queryClient = createQueryClient();
      let resolveCreate: (value: unknown) => void = () => {};
      mockCreateAssetCriticality.mockReturnValue(
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
      );
      const { result } = renderCriticalityHook(queryClient, false);

      act(() => {
        result.current.assignAssetCriticality.mutate({
          idField: 'entity.id',
          idValue: 'entity-1',
          criticalityLevel: 'medium_impact',
        });
      });

      await waitFor(() =>
        expect(queryClient.getQueryData(QUERY_KEY)).toEqual({ criticality_level: 'medium_impact' })
      );

      await act(async () => resolveCreate({ criticality_level: 'medium_impact' }));
    });

    it('restores the previous cached value when the request fails', async () => {
      const queryClient = createQueryClient();
      queryClient.setQueryData(QUERY_KEY, { criticality_level: 'extreme_impact' });
      mockCreateAssetCriticality.mockRejectedValue(new Error('boom'));
      const { result } = renderCriticalityHook(queryClient, false);

      await act(async () => {
        await result.current.assignAssetCriticality
          .mutateAsync({
            idField: 'entity.id',
            idValue: 'entity-1',
            criticalityLevel: 'low_impact',
          })
          .catch(() => {});
      });

      await waitFor(() => expect(result.current.assignAssetCriticality.isError).toBe(true));
      expect(queryClient.getQueryData(QUERY_KEY)).toEqual({ criticality_level: 'extreme_impact' });
    });

    it('falls back to "unassigned" when the request fails and nothing was cached', async () => {
      const queryClient = createQueryClient();
      mockCreateAssetCriticality.mockRejectedValue(new Error('boom'));
      const { result } = renderCriticalityHook(queryClient, false);

      await act(async () => {
        await result.current.assignAssetCriticality
          .mutateAsync({
            idField: 'entity.id',
            idValue: 'entity-1',
            criticalityLevel: 'low_impact',
          })
          .catch(() => {});
      });

      expect(queryClient.getQueryData(QUERY_KEY)).toEqual({ criticality_level: 'unassigned' });
    });
  });
});
