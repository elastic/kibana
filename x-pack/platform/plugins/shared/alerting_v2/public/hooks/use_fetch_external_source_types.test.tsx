/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import type { ListExternalSourceTypesResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH } from '@kbn/alerting-v2-constants';
import {
  fetchExternalSourceTypes,
  useFetchExternalSourceTypes,
} from './use_fetch_external_source_types';

const mockHttp = httpServiceMock.createStartContract();
const mockNotifications = notificationServiceMock.createStartContract();

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (key: string) => (key === 'http' ? mockHttp : mockNotifications),
}));

const typesResponse: ListExternalSourceTypesResponse = {
  inbound_events_enabled: true,
  types: [
    {
      type: 'datadog',
      connector_type_id: '.datadog',
      available: true,
      minimum_license_required: 'enterprise',
      checks: {
        connector_type_registered: true,
        enabled_in_config: true,
        enabled_in_license: true,
      },
    },
  ],
};

describe('fetchExternalSourceTypes', () => {
  it('requests the external source types', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue(typesResponse);

    await expect(fetchExternalSourceTypes(http)).resolves.toEqual(typesResponse);
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH);
  });
});

describe('useFetchExternalSourceTypes', () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient.clear();
  });

  it('returns the external source types', async () => {
    mockHttp.get.mockResolvedValue(typesResponse);
    const { result } = renderHook(() => useFetchExternalSourceTypes(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual(typesResponse);
    expect(mockHttp.get).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_TYPES_API_PATH);
    expect(mockNotifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('shows an error toast when the request fails', async () => {
    const error = new Error('types failed');
    mockHttp.get.mockRejectedValue(error);
    const { result } = renderHook(() => useFetchExternalSourceTypes(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(mockNotifications.toasts.addError).toHaveBeenCalledWith(error, {
      title: 'Failed to load external source types',
    });
    expect(result.current.data).toBeUndefined();
  });

  it('does not request the types when disabled', () => {
    const { result } = renderHook(() => useFetchExternalSourceTypes({ enabled: false }), {
      wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(mockHttp.get).not.toHaveBeenCalled();
  });

  it('reuses the loaded types when another component mounts', async () => {
    mockHttp.get.mockResolvedValue(typesResponse);
    const { result: first } = renderHook(() => useFetchExternalSourceTypes(), { wrapper });
    await waitFor(() => expect(first.current.isSuccess).toBe(true));

    const { result: second } = renderHook(() => useFetchExternalSourceTypes(), { wrapper });

    expect(second.current.data).toEqual(typesResponse);
    expect(second.current.isFetching).toBe(false);
    expect(mockHttp.get).toHaveBeenCalledTimes(1);
  });
});
