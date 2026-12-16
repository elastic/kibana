/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { InvestigationView } from '@kbn/agentic-investigations-plugin/common/investigations/saved_view';
import {
  useCreateInvestigationView,
  useDeleteInvestigationView,
  useInvestigationViews,
  useUpdateInvestigationView,
} from './use_investigation_views_api';

const VIEWS_URL = '/internal/investigations/investigation_views';

const VIEW: InvestigationView = {
  id: 'view-1',
  name: 'My criticals',
  state: { severity: ['critical'] },
  created_at: '2026-06-01T10:00:00.000Z',
  updated_at: '2026-06-01T10:00:00.000Z',
};

const setup = () => {
  const core = coreMock.createStart();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper: React.FC<React.PropsWithChildren<{}>> = ({ children }) => (
    <KibanaContextProvider services={core}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </KibanaContextProvider>
  );
  return { http: core.http, wrapper };
};

/** Renders the list beside a mutation, so a test can see the mutation refresh the list. */
const renderWithList = <T,>(useMutationHook: () => T) => {
  const { http, wrapper } = setup();
  http.get.mockResolvedValue({ views: [VIEW] });
  const rendered = renderHook(
    () => ({ list: useInvestigationViews(), mutation: useMutationHook() }),
    { wrapper }
  );
  return { http, ...rendered };
};

describe('useInvestigationViews', () => {
  it('lists the saved views', async () => {
    const { http, wrapper } = setup();
    http.get.mockResolvedValue({ views: [VIEW] });

    const { result } = renderHook(() => useInvestigationViews(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(http.get).toHaveBeenCalledWith(VIEWS_URL, { version: '1' });
    expect(result.current.data).toEqual([VIEW]);
  });

  it('does not request while disabled', () => {
    const { http, wrapper } = setup();

    renderHook(() => useInvestigationViews(false), { wrapper });

    expect(http.get).not.toHaveBeenCalled();
  });
});

describe('useCreateInvestigationView', () => {
  it('posts the view and refreshes the list', async () => {
    const { http, result } = renderWithList(useCreateInvestigationView);
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    http.post.mockResolvedValue(VIEW);

    const body = { name: 'My criticals', state: { severity: ['critical'] } };
    await act(() => result.current.mutation.mutateAsync(body));

    expect(http.post).toHaveBeenCalledWith(VIEWS_URL, {
      version: '1',
      body: JSON.stringify(body),
    });
    await waitFor(() => expect(http.get).toHaveBeenCalledTimes(2));
  });

  it('does not refresh the list when the save fails', async () => {
    const { http, result } = renderWithList(useCreateInvestigationView);
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    http.post.mockRejectedValue(new Error('boom'));

    await act(async () => {
      await expect(result.current.mutation.mutateAsync({ name: 'x', state: {} })).rejects.toThrow(
        'boom'
      );
    });

    expect(http.get).toHaveBeenCalledTimes(1);
  });
});

describe('useUpdateInvestigationView', () => {
  it('puts the change on the view, encoding its id, and refreshes the list', async () => {
    const { http, result } = renderWithList(useUpdateInvestigationView);
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    http.put.mockResolvedValue(VIEW);

    await act(() =>
      result.current.mutation.mutateAsync({ id: 'view/1', body: { name: 'Renamed' } })
    );

    expect(http.put).toHaveBeenCalledWith(`${VIEWS_URL}/view%2F1`, {
      version: '1',
      body: JSON.stringify({ name: 'Renamed' }),
    });
    await waitFor(() => expect(http.get).toHaveBeenCalledTimes(2));
  });
});

describe('useDeleteInvestigationView', () => {
  it('deletes the view and refreshes the list', async () => {
    const { http, result } = renderWithList(useDeleteInvestigationView);
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    http.delete.mockResolvedValue({});

    await act(() => result.current.mutation.mutateAsync('view-1'));

    expect(http.delete).toHaveBeenCalledWith(`${VIEWS_URL}/view-1`, { version: '1' });
    await waitFor(() => expect(http.get).toHaveBeenCalledTimes(2));
  });
});
