/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { sendGetActionStatus } from '../../../../hooks';
import type { TrackedUpgrade } from '../utils/upgrade_progress';

import { useTrackedUpgrades } from './use_tracked_upgrades';

jest.mock('../../../../hooks');

const mockedSendGetActionStatus = jest.mocked(sendGetActionStatus);

const upgrade: TrackedUpgrade = {
  actionId: 'action-1',
  targetVersion: '9.2.1',
  label: '9.1.x',
  agentCount: 10,
  startedAt: new Date().toISOString(),
};

describe('useTrackedUpgrades', () => {
  let wrapper: FC<PropsWithChildren>;

  beforeEach(() => {
    jest.resetAllMocks();
    sessionStorage.clear();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  });

  it('tracks nothing and requests nothing at first', () => {
    const { result } = renderHook(() => useTrackedUpgrades(), { wrapper });

    expect(result.current.upgrades).toEqual([]);
    expect(mockedSendGetActionStatus).not.toHaveBeenCalled();
  });

  it('follows the action of a tracked upgrade', async () => {
    mockedSendGetActionStatus.mockResolvedValue({
      data: {
        items: [
          {
            actionId: 'action-1',
            status: 'IN_PROGRESS',
            nbAgentsActioned: 10,
            nbAgentsAck: 4,
            nbAgentsFailed: 1,
          },
          { actionId: 'another-action', status: 'COMPLETE' },
        ],
      },
    } as any);
    const { result } = renderHook(() => useTrackedUpgrades(), { wrapper });

    act(() => result.current.track('minor:9.1', upgrade));

    await waitFor(() => expect(result.current.upgrades[0]?.action).toBeDefined());

    expect(mockedSendGetActionStatus).toHaveBeenCalledWith({
      perPage: 100,
      latest: 3 * 24 * 60 * 60 * 1000,
    });
    expect(result.current.upgrades).toHaveLength(1);
    expect(result.current.upgrades[0]).toMatchObject({
      groupKey: 'minor:9.1',
      progress: { phase: 'inProgress', isActive: true, upgraded: 4, failed: 1, percent: 50 },
    });
  });

  it('keeps the tracked upgrades for the browser session', () => {
    sessionStorage.setItem(
      'fleet.agentListTrackedUpgrades',
      JSON.stringify({ 'minor:9.1': upgrade })
    );
    mockedSendGetActionStatus.mockResolvedValue({ data: { items: [] } } as any);

    const { result } = renderHook(() => useTrackedUpgrades(), { wrapper });

    expect(result.current.upgrades.map((state) => state.groupKey)).toEqual(['minor:9.1']);
  });

  it('stops following an upgrade that is dismissed', async () => {
    mockedSendGetActionStatus.mockResolvedValue({ data: { items: [] } } as any);
    const { result } = renderHook(() => useTrackedUpgrades(), { wrapper });

    act(() => result.current.track('minor:9.1', upgrade));
    act(() => result.current.track('patch:9.2/9.2.0', { ...upgrade, actionId: 'action-2' }));
    expect(result.current.upgrades).toHaveLength(2);

    act(() => result.current.dismiss('minor:9.1'));

    expect(result.current.upgrades.map((state) => state.groupKey)).toEqual(['patch:9.2/9.2.0']);
  });

  it('reports a failed request as a missing action, not as an error', async () => {
    mockedSendGetActionStatus.mockResolvedValue({ error: { message: 'boom' } } as any);
    const { result } = renderHook(() => useTrackedUpgrades(), { wrapper });

    act(() => result.current.track('minor:9.1', upgrade));

    await waitFor(() => expect(mockedSendGetActionStatus).toHaveBeenCalled());
    expect(result.current.upgrades[0].progress.phase).toBe('starting');
  });
});
