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

import { sendGetAgentsForRq } from '../../../../hooks';
import { groupAgentVersions } from '../utils/group_agent_versions';
import {
  FAILED_UPGRADES_KUERY,
  ROLLBACK_AVAILABLE_KUERY,
  ROLLED_BACK_UPGRADES_KUERY,
  STUCK_UPGRADES_KUERY,
} from '../utils/insight_signals';

import { useAgentInsights } from './use_agent_insights';
import { useAgentVersionSummary } from './use_agent_version_summary';

jest.mock('../../../../hooks');
jest.mock('./use_agent_version_summary');

const mockedSendGetAgentsForRq = jest.mocked(sendGetAgentsForRq);
const mockedUseAgentVersionSummary = jest.mocked(useAgentVersionSummary);

const statusSummary = {
  online: 0,
  error: 0,
  inactive: 0,
  offline: 0,
  updating: 0,
  unenrolled: 0,
  degraded: 0,
  enrolling: 0,
  unenrolling: 0,
  orphaned: 0,
  uninstalled: 0,
};

const mockVersionSummary = () => {
  mockedUseAgentVersionSummary.mockReturnValue({
    groups: groupAgentVersions(
      [
        { version: '9.2.1', total: 10, statusSummary: { ...statusSummary, online: 10 } },
        { version: '9.1.3', total: 5, statusSummary: { ...statusSummary, error: 2, degraded: 1 } },
        { version: '8.19.5', total: 4, statusSummary: { ...statusSummary, online: 4 } },
      ],
      '9.2.1'
    ),
    latestVersion: '9.2.1',
    totalAgents: 19,
    otherAgents: 0,
    agentPolicyIds: ['policy-a', 'policy-without-news#9.2', 'policy-hosted'],
    isSuccess: true,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  });
};

describe('useAgentInsights', () => {
  let wrapper: FC<PropsWithChildren>;
  let queryClient: QueryClient;
  const policies = [
    { id: 'policy-a', revision: 3 },
    // No agent is enrolled in this one: it is not checked
    { id: 'policy-empty', revision: 4 },
    // At revision 1, no agent can be behind
    { id: 'policy-without-news', revision: 1 },
    { id: 'policy-hosted', revision: 1, is_managed: true },
  ] as any;

  beforeEach(() => {
    jest.resetAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    mockVersionSummary();
    mockedSendGetAgentsForRq.mockImplementation(async (query: any) => {
      const kuery: string = query.kuery ?? '';
      if (query.getStatusSummary) {
        return {
          total: 30,
          statusSummary: {
            ...statusSummary,
            online: 14,
            error: 2,
            degraded: 1,
            offline: 12,
            updating: 1,
          },
        } as any;
      }
      // The stuck query also leaves out the failed upgrades, so it holds their text: check it first
      if (kuery.includes(STUCK_UPGRADES_KUERY)) return { total: 4 } as any;
      if (kuery.includes(ROLLED_BACK_UPGRADES_KUERY)) return { total: 2 } as any;
      if (kuery.includes(ROLLBACK_AVAILABLE_KUERY)) return { total: 6 } as any;
      if (kuery.includes(FAILED_UPGRADES_KUERY)) return { total: 3 } as any;
      if (kuery.includes('policy_revision_idx')) return { total: 17 } as any;
      if (kuery.includes('and not (')) return { total: 250 } as any;
      if (kuery.includes('policy-hosted')) return { total: 13 } as any;
      return { total: 0 } as any;
    });
  });

  const renderInsights = (props = {}) =>
    renderHook(
      () =>
        useAgentInsights({
          kuery: 'tags:prod',
          showInactive: false,
          showAgentless: true,
          agentPolicies: policies,
          ...props,
        }),
      { wrapper }
    );

  it('builds the tiles from the status counts, the version summary and the counts of agents', async () => {
    const { result } = renderInsights();

    await waitFor(() => expect(result.current.tiles).toHaveLength(10));

    expect(result.current.enrolledAgents).toBe(30);
    expect(result.current.tiles).toEqual([
      expect.objectContaining({ id: 'enrolled', count: 30 }),
      expect.objectContaining({ id: 'healthy', count: 14, total: 30 }),
      expect.objectContaining({ id: 'unhealthy', count: 3, total: 30 }),
      expect.objectContaining({ id: 'offline', count: 12 }),
      expect.objectContaining({ id: 'userManaged', count: 250 }),
      expect.objectContaining({ id: 'outOfSync', count: 17 }),
      expect.objectContaining({ id: 'hosted', count: 13 }),
      expect.objectContaining({
        id: 'upgradeAvailable',
        count: 9,
        versions: 2,
        oldestVersion: '8.19.x',
      }),
      expect.objectContaining({ id: 'updating', count: 1 }),
      // Failed and stuck upgrades are counted in the upgrade problems
      expect.objectContaining({
        id: 'upgradeProblems',
        count: 3 + 2 + 4,
        failedUpgrades: 3,
        rolledBackUpgrades: 2,
        stuckUpgrades: 4,
      }),
    ]);
  });

  it('counts the agents within the search and filters of the list', async () => {
    renderInsights({ statusFreeKuery: 'tags:prod' });

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalledTimes(7));

    const kueries = mockedSendGetAgentsForRq.mock.calls.map(([query]) => query.kuery);
    expect(kueries).toContain(`(tags:prod) and ${FAILED_UPGRADES_KUERY}`);
    expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
      expect.objectContaining({ perPage: 0, showInactive: false, showAgentless: true })
    );
  });

  it('counts the statuses without the Status filter, and with the inactive agents', async () => {
    renderInsights({ kuery: 'status:offline and tags:prod', statusFreeKuery: 'tags:prod' });

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalled());

    expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith({
      perPage: 0,
      kuery: 'tags:prod',
      showInactive: true,
      showAgentless: true,
      getStatusSummary: true,
    });
  });

  it('counts the agents that can be rolled back only when the rollback is available', async () => {
    const { result } = renderInsights({ isRollbackEnabled: true });
    await waitFor(() =>
      expect(result.current.tiles.map((tile) => tile.id)).toContain('rollbackAvailable')
    );

    mockedSendGetAgentsForRq.mockClear();
    queryClient.clear();
    const withoutRollback = renderInsights();
    await waitFor(() => expect(withoutRollback.result.current.tiles.length).toBeGreaterThan(0));

    expect(withoutRollback.result.current.tiles.map((tile) => tile.id)).not.toContain(
      'rollbackAvailable'
    );
    const kueries = mockedSendGetAgentsForRq.mock.calls.map(([query]) => query.kuery ?? '');
    expect(kueries.some((kuery) => kuery.includes(ROLLBACK_AVAILABLE_KUERY))).toBe(false);
  });

  it('only checks the policies that have agents', async () => {
    renderInsights();

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalled());

    const outOfSyncKueries = mockedSendGetAgentsForRq.mock.calls
      .map(([query]) => query.kuery ?? '')
      .filter((kuery) => kuery.includes('policy_revision_idx'));
    expect(outOfSyncKueries).toHaveLength(1);
    expect(outOfSyncKueries[0]).toContain('policy-a');
    expect(outOfSyncKueries[0]).not.toContain('policy-empty');
    expect(outOfSyncKueries[0]).not.toContain('policy-without-news');
  });

  it('waits for the policies of the agents before counting the upgrades and policies', () => {
    mockedUseAgentVersionSummary.mockReturnValue({
      ...mockedUseAgentVersionSummary(),
      isSuccess: false,
      isLoading: true,
    } as any);

    const { result } = renderInsights();

    const kueries = mockedSendGetAgentsForRq.mock.calls.map(([query]) => query.kuery ?? '');
    expect(kueries.some((kuery) => kuery.includes(FAILED_UPGRADES_KUERY))).toBe(false);
    expect(result.current.isLoading).toBe(true);
  });

  it('keeps the tiles when a refresh fails', async () => {
    const { result } = renderInsights();
    await waitFor(() => expect(result.current.tiles.length).toBeGreaterThan(0));

    mockedSendGetAgentsForRq.mockRejectedValue(new Error('request too long'));
    await act(async () => {
      await queryClient.refetchQueries();
    });

    expect(result.current.isError).toBe(false);
    expect(result.current.tiles.length).toBeGreaterThan(0);
  });

  it('does not check the policy revisions when there is no policy', async () => {
    renderInsights({ agentPolicies: [] });

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalled());

    const kueries = mockedSendGetAgentsForRq.mock.calls.map(([query]) => query.kuery ?? '');
    expect(kueries.some((kuery) => kuery.includes('policy_revision_idx'))).toBe(false);
  });

  it('has no tile while loading and reports errors', async () => {
    mockedSendGetAgentsForRq.mockRejectedValue(new Error('boom'));

    const { result } = renderInsights();

    expect(result.current.tiles).toEqual([]);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.tiles).toEqual([]);
  });

  it('sends nothing when disabled', () => {
    renderInsights({ enabled: false });

    expect(mockedSendGetAgentsForRq).not.toHaveBeenCalled();
    expect(mockedUseAgentVersionSummary).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });
});
