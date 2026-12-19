/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { screen } from '@testing-library/react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { Connector } from '@kbn/search-connectors';
import { ConnectorStatus } from '@kbn/search-connectors';

import { AppContextProvider } from '../../app_context';
import type { AppDependencies, SearchConnectorsPluginStartDependencies } from '../../types';
import type { GetConnectorAgentlessPolicyApiResponse } from '../../api/connector/get_connector_agentless_policy_api_logic';
import { ConnectorStats } from './connector_stats';

jest.mock('@kbn/kibana-react-plugin/public');
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useHistory: () => ({
    createHref: ({ pathname }: { pathname: string }) => pathname,
  }),
}));
jest.mock('./connector_detail', () => ({
  ConnectorDetailTabId: {
    CONFIGURATION: 'configuration',
    DOCUMENTS: 'documents',
  },
}));

const CONNECTOR_ID = '65b72bc6-823e-4278-8f21-9864c8a93046';
const AGENT_ID = 'b03f48ce-7150-11f1-b0f6-56955dd08213';

const connector = {
  id: CONNECTOR_ID,
  index_name: 'search-jira',
  is_native: true,
  service_type: 'jira',
  status: ConnectorStatus.CONNECTED,
} as unknown as Connector;

const agentlessOverview = {
  agent: { id: AGENT_ID, status: 'online' },
  policy: { id: 'policy-id', name: 'policy-name' },
} as unknown as GetConnectorAgentlessPolicyApiResponse;

const useKibanaMock = useKibana as jest.MockedFunction<typeof useKibana>;

describe('ConnectorStats', () => {
  const appContext = {
    connectorTypes: [],
    hasPlatinumLicense: false,
    isAgentlessEnabled: true,
    isCloud: true,
    kibanaVersion: '9.4.0',
    plugins: {} as unknown as SearchConnectorsPluginStartDependencies,
  } as AppDependencies;

  beforeEach(() => {
    jest.clearAllMocks();
    useKibanaMock.mockReturnValue({
      services: { http: httpServiceMock.createSetupContract() },
    } as unknown as ReturnType<typeof useKibana>);
  });

  const renderStats = (overview?: GetConnectorAgentlessPolicyApiResponse) =>
    renderWithKibanaRenderContext(
      <AppContextProvider value={appContext}>
        <ConnectorStats connector={connector} agentlessOverview={overview} />
      </AppContextProvider>
    );

  it('does not offer a logs link for an agentless connector', () => {
    renderStats(agentlessOverview);

    expect(screen.queryByTestId('connectorStatsViewLogsButton')).not.toBeInTheDocument();
  });

  it('links to the agent and its policy in Fleet', () => {
    renderStats(agentlessOverview);

    expect(
      screen.getByTestId('contentConnectorsConnectorStatsHostOverviewButton')
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('contentConnectorsConnectorStatsManagePolicyButton')
    ).toBeInTheDocument();
  });

  it('hides the agent link when the connector has no agent', () => {
    renderStats(undefined);

    expect(
      screen.queryByTestId('contentConnectorsConnectorStatsHostOverviewButton')
    ).not.toBeInTheDocument();
  });
});
