/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useSelector } from 'react-redux-v7';
import type { DataView } from '@kbn/data-views-plugin/public';
import { useSecurityDefaultDataView } from './use_security_default_data_view';

jest.mock('react-redux-v7', () => ({
  ...jest.requireActual('react-redux-v7'),
  useSelector: jest.fn(),
}));

const mockGet = jest.fn();
jest.mock('../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { dataViews: { get: mockGet } } }),
}));

const DEFAULT_DATA_VIEW_ID = 'security-solution-default';
const dataView = { id: DEFAULT_DATA_VIEW_ID } as DataView;

const renderUseSecurityDefaultDataView = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useSecurityDefaultDataView(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
};

describe('useSecurityDefaultDataView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue(dataView);
  });

  it('should return the Security default data view once the data view manager is ready', async () => {
    jest
      .mocked(useSelector)
      .mockReturnValue({ defaultDataViewId: DEFAULT_DATA_VIEW_ID, status: 'ready' });

    const { result } = renderUseSecurityDefaultDataView();

    await waitFor(() => expect(result.current).toBe(dataView));
    expect(mockGet).toHaveBeenCalledWith(DEFAULT_DATA_VIEW_ID);
  });

  it.each([
    [
      'the data view manager is not ready',
      { defaultDataViewId: DEFAULT_DATA_VIEW_ID, status: 'loading' },
    ],
    ['there is no default data view id', { defaultDataViewId: null, status: 'ready' }],
  ])('should not fetch when %s', (_, state) => {
    jest.mocked(useSelector).mockReturnValue(state);

    const { result } = renderUseSecurityDefaultDataView();

    expect(result.current).toBeUndefined();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('should return undefined when the data view cannot be retrieved', async () => {
    jest
      .mocked(useSelector)
      .mockReturnValue({ defaultDataViewId: DEFAULT_DATA_VIEW_ID, status: 'ready' });
    mockGet.mockRejectedValue(new Error('not found'));

    const { result } = renderUseSecurityDefaultDataView();

    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });
});
