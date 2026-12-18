/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, PropsWithChildren } from 'react';
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';

import { sendGetAgentsForRq, useGetAgentsAvailableVersionsQuery } from '../../../../hooks';

import { useAgentVersionSummary } from './use_agent_version_summary';

jest.mock('../../../../hooks');

const mockedSendGetAgentsForRq = jest.mocked(sendGetAgentsForRq);
const mockedUseAvailableVersions = jest.mocked(useGetAgentsAvailableVersionsQuery);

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

describe('useAgentVersionSummary', () => {
  let wrapper: FC<PropsWithChildren>;

  beforeEach(() => {
    jest.resetAllMocks();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    mockedUseAvailableVersions.mockReturnValue({ data: { items: ['9.2.1', '9.2.0'] } } as any);
  });

  it('requests the version summary with the filters of the list and groups the result', async () => {
    mockedSendGetAgentsForRq.mockResolvedValue({
      total: 5,
      versionSummary: [
        { version: '9.2.1', total: 3, statusSummary },
        { version: '9.1.3', total: 2, statusSummary },
      ],
      versionSummaryOtherAgents: 4,
      agentPolicyIds: ['policy-a', 'policy-b'],
    } as any);

    const { result } = renderHook(
      () => useAgentVersionSummary({ kuery: 'tags:a', showInactive: true, showAgentless: false }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.groups).toHaveLength(2));

    expect(mockedSendGetAgentsForRq).toHaveBeenCalledWith({
      perPage: 0,
      kuery: 'tags:a',
      showInactive: true,
      showAgentless: false,
      getVersionSummary: true,
    });
    expect(result.current.groups.map((group) => group.label)).toEqual(['9.2.x', '9.1.x']);
    expect(result.current.groups[1].isBehind).toBe(true);
    expect(result.current.latestVersion).toBe('9.2.1');
    expect(result.current.totalAgents).toBe(5);
    expect(result.current.otherAgents).toBe(4);
    expect(result.current.agentPolicyIds).toEqual(['policy-a', 'policy-b']);
  });

  it('does not send the request when disabled', () => {
    renderHook(
      () => useAgentVersionSummary({ showInactive: false, showAgentless: true, enabled: false }),
      { wrapper }
    );

    expect(mockedSendGetAgentsForRq).not.toHaveBeenCalled();
  });

  it('sends no kuery when the list has none', async () => {
    mockedSendGetAgentsForRq.mockResolvedValue({ total: 0, versionSummary: [] } as any);

    renderHook(
      () => useAgentVersionSummary({ kuery: '', showInactive: false, showAgentless: true }),
      {
        wrapper,
      }
    );

    await waitFor(() => expect(mockedSendGetAgentsForRq).toHaveBeenCalled());
    expect(mockedSendGetAgentsForRq.mock.calls[0][0]).toMatchObject({ kuery: undefined });
  });
});
