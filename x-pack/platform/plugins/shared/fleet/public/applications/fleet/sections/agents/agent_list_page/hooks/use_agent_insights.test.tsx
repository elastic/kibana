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

import { sendGetAgentsForRq, sendGetAllFleetServerAgents } from '../../../../hooks';
import { groupAgentVersions } from '../utils/group_agent_versions';
import {
  FAILED_UPGRADES_KUERY,
  LONG_OFFLINE_KUERY,
  STUCK_UPGRADES_KUERY,
} from '../utils/insight_signals';

import { useAgentInsights } from './use_agent_insights';
import { useAgentVersionSummary } from './use_agent_version_summary';

jest.mock('../../../../hooks');
jest.mock('./use_agent_version_summary');

const mockedSendGetAgentsForRq = jest.mocked(sendGetAgentsForRq);
const mockedSendGetAllFleetServerAgents = jest.mocked(sendGetAllFleetServerAgents);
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
    agentPolicyIds: ['policy-a', 'policy-without-news#9.2'],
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
  ] as any;

  beforeEach(() => {
    jest.resetAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    mockVersionSummary();
    mockedSendGetAllFleetServerAgents.mockResolvedValue({ allFleetServerAgents: [] });
    mockedSendGetAgentsForRq.mockImplementation(async (query: any) => {
      const kuery: string = query.kuery ?? '';
      if (query.perPage === 1) {
        return { items: [{ last_checkin: '2026-11-01T00:00:00Z' }], total: 12 } as any;
      }
      // The stuck query also leaves out the failed upgrades, so it holds their text: check it first
      if (kuery.includes(STUCK_UPGRADES_KUERY)) return { total: 4 } as any;
      if (kuery.includes(FAILED_UPGRADES_KUERY)) return { total: 3 } as any;
      if (kuery.includes('policy_revision_idx')) return { total: 17 } as any;
      if (kuery.includes(LONG_OFFLINE_KUERY)) return { total: 12 } as any;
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

  it('builds the tiles from the version summary and the counts of agents', async () => {
    const { result } = renderInsights();

    await waitFor(() => expect(result.current.tiles).toHaveLength(4));

    expect(result.current.tiles).toEqual([
      expect.objectContaining({
        id: 'issues',
        count: 3 + 3 + 4,
        unhealthy: 3,
        failedUpgrades: 3,
        stuckUpgrades: 4,
      }),
      expect.objectContaining({
        id: 'upgradeAvailable',
        count: 9,
        versions: 2,
        oldestVersion: '8.19.x',
      }),
      expect.objectContaining({ id: 'outOfSync', count: 17 }),
      expect.objectContaining({
        id: 'offline',
        count: 12,
        oldestCheckin: '2026-11-01T00:00:00Z',
      }),
    ]);
  });

  it('counts the agents within the search and filters of the list', async () => {
    renderInsights();

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalled());

    const kueries = mockedSendGetAgentsForRq.mock.calls.map(([query]) => query.kuery);
    expect(kueries).toContain(`(tags:prod) and ${FAILED_UPGRADES_KUERY}`);
    expect(kueries).toContain(`(tags:prod) and ${LONG_OFFLINE_KUERY}`);
    expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith(
      expect.objectContaining({ perPage: 0, showInactive: false, showAgentless: true })
    );
  });

  it('only asks for the oldest offline agent when there are offline agents', async () => {
    mockedSendGetAgentsForRq.mockResolvedValue({ total: 0, items: [] } as any);

    const { result } = renderInsights();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(
      mockedSendGetAgentsForRq.mock.calls.filter(([query]) => query.perPage === 1)
    ).toHaveLength(0);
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

  it('waits for the policies of the agents before counting', () => {
    mockedUseAgentVersionSummary.mockReturnValue({
      ...mockedUseAgentVersionSummary(),
      isSuccess: false,
      isLoading: true,
    } as any);

    const { result } = renderInsights();

    expect(mockedSendGetAgentsForRq).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(true);
  });

  it('keeps the tiles when a refresh fails', async () => {
    const { result } = renderInsights();
    await waitFor(() => expect(result.current.tiles.length).toBeGreaterThan(0));

    mockedSendGetAgentsForRq.mockRejectedValue(new Error('request too long'));
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['agent-insights'] });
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

  describe('Fleet Server', () => {
    it('shows the Fleet Servers that are not online, whatever the filters of the list', async () => {
      mockedSendGetAllFleetServerAgents.mockResolvedValue({
        allFleetServerAgents: [
          { id: 'fs-1', status: 'online', policy_id: 'fleet-server-policy' },
          { id: 'fs-2', status: 'offline', policy_id: 'fleet-server-policy' },
          { id: 'fs-3', status: 'online', policy_id: 'fleet-server-policy#9.2' },
        ],
      } as any);

      const { result } = renderInsights();

      await waitFor(() =>
        expect(result.current.tiles.map((tile) => tile.id)).toContain('fleetServer')
      );

      const tile = result.current.tiles.find((item) => item.id === 'fleetServer');
      expect(tile).toMatchObject({ count: 1, online: 2, total: 3 });
      expect(tile?.action).toEqual({
        type: 'kuery',
        kuery: expect.stringContaining('fleet-server-policy'),
      });
      expect(mockedSendGetAllFleetServerAgents).toHaveBeenCalledWith();
    });

    it('has no tile when every Fleet Server is online', async () => {
      mockedSendGetAllFleetServerAgents.mockResolvedValue({
        allFleetServerAgents: [{ id: 'fs-1', status: 'online', policy_id: 'fleet-server-policy' }],
      } as any);

      const { result } = renderInsights();

      await waitFor(() => expect(result.current.tiles.length).toBeGreaterThan(0));
      await waitFor(() => expect(mockedSendGetAllFleetServerAgents).toHaveBeenCalled());

      expect(result.current.tiles.map((tile) => tile.id)).not.toContain('fleetServer');
    });

    it('has no tile when there is no Fleet Server', async () => {
      const { result } = renderInsights();

      await waitFor(() => expect(result.current.tiles.length).toBeGreaterThan(0));

      expect(result.current.tiles.map((tile) => tile.id)).not.toContain('fleetServer');
    });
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
