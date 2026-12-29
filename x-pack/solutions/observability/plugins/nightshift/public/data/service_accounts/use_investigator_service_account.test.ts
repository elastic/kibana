/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '../../hooks/use_kibana';
import { hideOverviewNavItem } from '../overview_nav/hide_overview_nav_item';
import { useSetUpNightshiftServiceAccount } from './use_investigator_service_account';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../overview_nav/hide_overview_nav_item', () => ({
  hideOverviewNavItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@kbn/nightshift-shared', () => ({
  ...jest.requireActual('@kbn/nightshift-shared'),
  ensureNightshiftServiceAccounts: jest
    .fn()
    .mockResolvedValue({ agent: 'kibana/nightshift_agent', automations: 'kibana/auto' }),
}));

const mockUseKibana = useKibana as jest.Mock;

const status = (overrides: Record<string, unknown> = {}) => ({
  serviceAccountsEnabled: true,
  canModifyBoundWorkflows: true,
  serviceAccountId: 'kibana/nightshift_agent',
  role: 'nightshift_agent',
  bound: true,
  serviceAccounts: [
    {
      kind: 'agent' as const,
      name: 'nightshift_agent',
      id: 'kibana/nightshift_agent',
      role: 'nightshift_agent',
    },
    {
      kind: 'automations' as const,
      name: 'nightshift_automations',
      id: 'kibana/nightshift_automations',
      role: 'nightshift_automations',
    },
  ],
  boundWorkflows: [],
  workflowId: 'system-nightshift-investigation-bound-default',
  installed: true,
  enabled: true,
  ...overrides,
});

describe('useSetUpNightshiftServiceAccount', () => {
  it('binds the space to its service accounts and installs the agent in one step', async () => {
    const fetch = jest.fn().mockResolvedValue(status());
    const addSuccess = jest.fn();
    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addSuccess, addError: jest.fn() } },
        nightshiftInvestigations: { investigationsClient: { fetch } },
        http: {},
        security: { serviceAccounts: {} },
        isServerless: false,
      },
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => useSetUpNightshiftServiceAccount(), {
      wrapper: ({ children }) =>
        React.createElement(QueryClientProvider, { client: queryClient }, children),
    });

    result.current.mutate();

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      'POST /internal/nightshift/investigations/service_account/_enable',
      'POST /internal/nightshift/onboarding/enable',
    ]);
    await waitFor(() =>
      expect(addSuccess).toHaveBeenCalledWith({ title: 'Elastic nightshift enabled' })
    );
  });

  it.each([
    ['moves Overview under More at once when the space is set up', {}, 1],
    ['leaves Overview alone when the space did not end up set up', { bound: false }, 0],
  ])('%s', async (_label, overrides, expectedCalls) => {
    const hideMock = hideOverviewNavItem as jest.Mock;
    hideMock.mockClear();
    const fetch = jest.fn().mockResolvedValue(status(overrides));
    const addSuccess = jest.fn();
    mockUseKibana.mockReturnValue({
      services: {
        notifications: { toasts: { addSuccess, addError: jest.fn() } },
        nightshiftInvestigations: { investigationsClient: { fetch } },
        http: {},
        security: { serviceAccounts: {} },
        isServerless: false,
      },
    });
    const { result } = renderHook(() => useSetUpNightshiftServiceAccount(), {
      wrapper: ({ children }) =>
        React.createElement(QueryClientProvider, { client: new QueryClient() }, children),
    });

    result.current.mutate();

    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    expect(hideMock).toHaveBeenCalledTimes(expectedCalls);
  });
});
