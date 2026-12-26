/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { useKibana } from '../../../hooks/use_kibana';
import { usePluginContext } from '../../../hooks/use_plugin_context';
import { GLOBAL_SETTINGS_QUERY_KEY } from './use_get_global_settings';
import { usePutGlobalSettings } from './use_put_global_settings';

jest.mock('../../../hooks/use_kibana');
jest.mock('../../../hooks/use_plugin_context');

const useKibanaMock = useKibana as jest.Mock;
const usePluginContextMock = usePluginContext as jest.Mock;
const mockFetch = jest.fn();

const settings = (periodDays: number): GetSLOGlobalSettingsResponse => ({
  sliRetention: {
    enabled: true,
    periodDays,
    updatedAt: '2026-12-01T10:00:00.000Z',
    effective: { enabled: true, periodDays, source: 'settings' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
});

describe('usePutGlobalSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaMock.mockReturnValue({
      services: { notifications: { toasts: { addSuccess: jest.fn(), addError: jest.fn() } } },
    });
    usePluginContextMock.mockReturnValue({ sloClient: { fetch: mockFetch } });
  });

  it('keeps the saved settings when a read started before the save finishes after it', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper: FC<PropsWithChildren<{}>> = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    let resolveStaleRead: (value: GetSLOGlobalSettingsResponse) => void = () => {};
    const staleRead = new Promise<GetSLOGlobalSettingsResponse>((resolve) => {
      resolveStaleRead = resolve;
    });
    queryClient
      .fetchQuery({ queryKey: GLOBAL_SETTINGS_QUERY_KEY, queryFn: () => staleRead })
      .catch(() => {});
    mockFetch.mockResolvedValue(settings(500));

    const { result } = renderHook(() => usePutGlobalSettings(), { wrapper });
    act(() => {
      result.current.mutate({ sliRetention: { enabled: true, periodDays: 500 } });
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(async () => {
      resolveStaleRead(settings(400));
      await staleRead;
    });

    expect(queryClient.getQueryData(GLOBAL_SETTINGS_QUERY_KEY)).toEqual(settings(500));
  });

  it('keeps a pending read when the save fails', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper: FC<PropsWithChildren<{}>> = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    let resolveRead: (value: GetSLOGlobalSettingsResponse) => void = () => {};
    const read = new Promise<GetSLOGlobalSettingsResponse>((resolve) => {
      resolveRead = resolve;
    });
    queryClient
      .fetchQuery({ queryKey: GLOBAL_SETTINGS_QUERY_KEY, queryFn: () => read })
      .catch(() => {});
    mockFetch.mockRejectedValue(new Error('Forbidden'));

    const { result } = renderHook(() => usePutGlobalSettings(), { wrapper });
    act(() => {
      result.current.mutate({ sliRetention: { enabled: true, periodDays: 500 } });
    });
    await waitFor(() => expect(result.current.isError).toBe(true));

    await act(async () => {
      resolveRead(settings(600));
      await read;
    });

    expect(queryClient.getQueryData(GLOBAL_SETTINGS_QUERY_KEY)).toEqual(settings(600));
  });
});
