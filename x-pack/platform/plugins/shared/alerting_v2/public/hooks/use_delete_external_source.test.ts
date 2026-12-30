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
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../constants';
import { invalidateExternalSourcesContentList } from './invalidate_external_sources_content_list';
import { externalSourceKeys } from './query_key_factory';
import { deleteExternalSource, useDeleteExternalSource } from './use_delete_external_source';

jest.mock('./invalidate_external_sources_content_list', () => ({
  invalidateExternalSourcesContentList: jest.fn(),
}));

const mockHttp = httpServiceMock.createStartContract();
const mockNotifications = notificationServiceMock.createStartContract();

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (key: string) => (key === 'http' ? mockHttp : mockNotifications),
}));

describe('deleteExternalSource', () => {
  it('sends a DELETE request for the external source', async () => {
    const http = httpServiceMock.createStartContract();
    http.delete.mockResolvedValue(undefined);

    await deleteExternalSource(http, 'source-1');

    expect(http.delete).toHaveBeenCalledWith(
      `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source-1`
    );
  });

  it('encodes the id in the path', async () => {
    const http = httpServiceMock.createStartContract();
    http.delete.mockResolvedValue(undefined);

    await deleteExternalSource(http, 'a/b');

    expect(http.delete).toHaveBeenCalledWith(
      `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/a%2Fb`
    );
  });
});

describe('useDeleteExternalSource', () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('deletes the external source, refreshes the list and shows a success toast', async () => {
    mockHttp.delete.mockResolvedValue(undefined);
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useDeleteExternalSource(), { wrapper });

    result.current.mutate('source-1');

    await waitFor(() => {
      expect(mockNotifications.toasts.addSuccess).toHaveBeenCalledWith(
        'External source deleted successfully'
      );
    });
    expect(mockHttp.delete).toHaveBeenCalledWith(
      `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source-1`
    );
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: externalSourceKeys.all });
    expect(invalidateExternalSourcesContentList).toHaveBeenCalledTimes(1);
    expect(mockNotifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('shows an error toast and keeps the list when the delete fails', async () => {
    const error = new Error('delete failed');
    mockHttp.delete.mockRejectedValue(error);
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useDeleteExternalSource(), { wrapper });

    result.current.mutate('source-1');

    await waitFor(() => {
      expect(mockNotifications.toasts.addError).toHaveBeenCalledWith(error, {
        title: 'Failed to delete external source',
      });
    });
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(invalidateExternalSourcesContentList).not.toHaveBeenCalled();
    expect(mockNotifications.toasts.addSuccess).not.toHaveBeenCalled();
  });
});
