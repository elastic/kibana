/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import React from 'react';

import { CLOUD_CONNECTOR_API_ROUTES } from '../../../constants';

import { useGetCloudConnector } from './use_get_cloud_connector';

jest.mock('@kbn/kibana-react-plugin/public');

const mockHttp = { get: jest.fn() };
const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

describe('useGetCloudConnector', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockUseKibana.mockReturnValue({ services: { http: mockHttp } } as unknown as ReturnType<
      typeof useKibana
    >);
  });

  it('reads one identity by id', async () => {
    const connector = { id: 'connector-21', name: 'Twenty-first', cloudProvider: 'aws' };
    mockHttp.get.mockResolvedValue({ item: connector });

    const { result } = renderHook(() => useGetCloudConnector('connector-21', { enabled: true }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data).toEqual(connector));
    expect(mockHttp.get).toHaveBeenCalledWith(
      CLOUD_CONNECTOR_API_ROUTES.INFO_PATTERN.replace('{cloudConnectorId}', 'connector-21')
    );
  });

  it('answers null when the identity no longer exists', async () => {
    mockHttp.get.mockRejectedValue({ body: { statusCode: 404 } });

    const { result } = renderHook(() => useGetCloudConnector('gone', { enabled: true }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data).toBeNull());
  });

  it("answers null for the route's real 404 response shape", async () => {
    mockHttp.get.mockRejectedValue({ response: { status: 404 }, body: { statusCode: 404 } });

    const { result } = renderHook(() => useGetCloudConnector('deleted', { enabled: true }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data).toBeNull());
  });

  it('reports other failures as errors, not as a missing identity', async () => {
    mockHttp.get.mockRejectedValue({ response: { status: 400 }, body: { statusCode: 400 } });

    const { result } = renderHook(() => useGetCloudConnector('connector-21', { enabled: true }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it('reads nothing while disabled or without an id', () => {
    renderHook(() => useGetCloudConnector('connector-21', { enabled: false }), { wrapper });
    renderHook(() => useGetCloudConnector(undefined, { enabled: true }), { wrapper });

    expect(mockHttp.get).not.toHaveBeenCalled();
  });
});
