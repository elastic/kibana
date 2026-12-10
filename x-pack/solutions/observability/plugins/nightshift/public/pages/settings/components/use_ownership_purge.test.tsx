/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '../../../hooks/use_kibana';
import { useOwnershipPurgePreview, usePurgeOwnership } from './use_ownership_purge';

jest.mock('../../../hooks/use_kibana');

const fetch = jest.fn();
const addSuccess = jest.fn();
const addDanger = jest.fn();

const setup = () => {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { wrapper, invalidate };
};

describe('ownership purge hooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        notifications: { toasts: { addSuccess, addDanger } },
        nightshiftInvestigations: { investigationsClient: { fetch } },
      },
    });
  });

  it('reads the counts only when asked to', async () => {
    fetch.mockResolvedValue({ teams: 2, services: 5 });
    const { wrapper } = setup();

    const off = renderHook(() => useOwnershipPurgePreview(false), { wrapper });
    expect(fetch).not.toHaveBeenCalled();
    off.unmount();

    const on = renderHook(() => useOwnershipPurgePreview(true), { wrapper });
    await waitFor(() => expect(on.result.current.data).toEqual({ teams: 2, services: 5 }));
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/nightshift/ownership/_purge/preview',
      expect.anything()
    );
  });

  it('purges, toasts the counts and refreshes the ownership queries', async () => {
    fetch.mockResolvedValue({ teams: 1, services: 4 });
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => usePurgeOwnership(), { wrapper });

    act(() => result.current.mutate());

    await waitFor(() => expect(addSuccess).toHaveBeenCalledWith('Purged 1 team and 4 services'));
    expect(fetch).toHaveBeenCalledWith('POST /internal/nightshift/ownership/_purge', {
      signal: null,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['nightshift.ownership'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['nightshift'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['nightshift.automations'] });
  });

  it('toasts an error and does not claim success when the purge fails', async () => {
    fetch.mockRejectedValue(new Error('nope'));
    const { wrapper } = setup();
    const { result } = renderHook(() => usePurgeOwnership(), { wrapper });

    act(() => result.current.mutate());

    await waitFor(() => expect(addDanger).toHaveBeenCalled());
    expect(addSuccess).not.toHaveBeenCalled();
  });
});
