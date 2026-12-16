/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY } from './use_fetch_investigations';
import { useKibana } from '../../hooks/use_kibana';
import { useRetryInvestigation } from './retry_investigation';

jest.mock('../../hooks/use_kibana');

const mockUseKibana = useKibana as jest.Mock;
const investigationsFetch = jest.fn();
const addSuccess = jest.fn();
const addError = jest.fn();

const renderRetryInvestigation = () => {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRetryInvestigation(), { wrapper });
  return { result, invalidateQueries };
};

describe('useRetryInvestigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    investigationsFetch.mockResolvedValue({ investigation_id: 'investigation-1' });
    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addError, addSuccess } },
        nightshiftInvestigations: { investigationsClient: { fetch: investigationsFetch } },
      },
    });
  });

  it('retries the investigation and refreshes the investigations list', async () => {
    const { result, invalidateQueries } = renderRetryInvestigation();

    act(() => result.current.retry('investigation-1'));

    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    expect(investigationsFetch).toHaveBeenCalledWith(
      'POST /internal/nightshift/investigations/{id}/_retry',
      { params: { path: { id: 'investigation-1' } }, signal: null }
    );
    expect(addSuccess).toHaveBeenCalledWith({ title: 'Retrying the investigation' });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
    });
    expect(addError).not.toHaveBeenCalled();
  });

  it('surfaces the API message of a refused retry and still refreshes the list', async () => {
    investigationsFetch.mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), {
        body: { message: 'Investigation "investigation-1" cannot be retried' },
      })
    );
    const { result, invalidateQueries } = renderRetryInvestigation();

    act(() => result.current.retry('investigation-1'));

    await waitFor(() => expect(addError).toHaveBeenCalled());
    expect(addError).toHaveBeenCalledWith(
      new Error('Investigation "investigation-1" cannot be retried'),
      { title: 'Could not retry the investigation' }
    );
    expect(addSuccess).not.toHaveBeenCalled();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: NIGHTSHIFT_INVESTIGATIONS_QUERY_KEY,
    });
  });
});
