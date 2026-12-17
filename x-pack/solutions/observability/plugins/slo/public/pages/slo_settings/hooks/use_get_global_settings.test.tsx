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
import { useGetGlobalSettings } from './use_get_global_settings';

jest.mock('../../../hooks/use_kibana');
jest.mock('../../../hooks/use_plugin_context');

const useKibanaMock = useKibana as jest.Mock;
const usePluginContextMock = usePluginContext as jest.Mock;
const mockFetch = jest.fn();
const mockAddError = jest.fn();

const settings: GetSLOGlobalSettingsResponse = {
  sliRetention: {
    enabled: false,
    periodDays: 365,
    updatedAt: null,
    effective: { enabled: false, periodDays: 365, source: 'default' },
  },
  sliIndexRounding: { rounding: 'monthly', source: 'default', updatedAt: null, schedule: null },
};

const renderUseGetGlobalSettings = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper: FC<PropsWithChildren<{}>> = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useGetGlobalSettings(), { wrapper });
};

describe('useGetGlobalSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaMock.mockReturnValue({
      services: { notifications: { toasts: { addError: mockAddError } } },
    });
    usePluginContextMock.mockReturnValue({ sloClient: { fetch: mockFetch } });
  });

  it('does not notify when the first read fails', async () => {
    mockFetch.mockRejectedValue(new Error('Forbidden'));

    const { result } = renderUseGetGlobalSettings();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockAddError).not.toHaveBeenCalled();
  });

  it('keeps the settings and notifies when a refresh fails', async () => {
    mockFetch.mockResolvedValueOnce(settings);
    const { result } = renderUseGetGlobalSettings();
    await waitFor(() => expect(result.current.data).toEqual(settings));

    mockFetch.mockRejectedValueOnce(new Error('Service Unavailable'));
    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.data).toEqual(settings);
    expect(mockAddError).toHaveBeenCalledWith(new Error('Service Unavailable'), {
      title: 'Something went wrong while refreshing the global SLO settings',
    });
  });

  it('does not notify when a refresh succeeds', async () => {
    mockFetch.mockResolvedValue(settings);
    const { result } = renderUseGetGlobalSettings();
    await waitFor(() => expect(result.current.data).toEqual(settings));

    await act(async () => {
      await result.current.refetch();
    });

    expect(mockAddError).not.toHaveBeenCalled();
  });
});
