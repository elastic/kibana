/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { SIGNIFICANT_EVENTS_LIST_QUERY_KEY } from '../query_keys';
import { isRecentInvestigationStart } from '../significant_events/recent_investigation_start';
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
  return { result, invalidateQueries, queryClient };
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

  it('retries the investigation, refreshes the lists and makes the events lists poll', async () => {
    const { result, invalidateQueries, queryClient } = renderRetryInvestigation();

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
    // The Detections events list. Without polling, an event's Failed state would stay until a reload.
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: SIGNIFICANT_EVENTS_LIST_QUERY_KEY,
    });
    expect(isRecentInvestigationStart(queryClient)).toBe(true);
    expect(addError).not.toHaveBeenCalled();
  });

  it('surfaces the API message of a refused retry, refreshes the list and does not poll', async () => {
    investigationsFetch.mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), {
        body: { message: 'Investigation "investigation-1" cannot be retried' },
      })
    );
    const { result, invalidateQueries, queryClient } = renderRetryInvestigation();

    act(() => result.current.retry('investigation-1'));

    await waitFor(() => expect(addError).toHaveBeenCalled());
    expect(isRecentInvestigationStart(queryClient)).toBe(false);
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
