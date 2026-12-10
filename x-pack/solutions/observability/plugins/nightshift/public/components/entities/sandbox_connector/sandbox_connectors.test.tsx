/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { fetchConnector } from '@kbn/alerts-ui-shared/src/common/apis/fetch_connector';
import { useKibana } from '../../../hooks/use_kibana';
import { makeConnectorScans, makeScan } from '../../../data/source_scan/test_utils';
import { ManageConnectorsMenu, SandboxConnectorsTable } from './sandbox_connectors';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('@kbn/alerts-ui-shared/src/common/apis/fetch_connector', () => ({
  fetchConnector: jest.fn(),
}));
const mockFetchConnector = fetchConnector as jest.Mock;

const mockUseKibana = useKibana as jest.Mock;

const connector = (id: string, is_preconfigured = false): SandboxConnector => ({
  id,
  name: `Connector ${id}`,
  connector_type_id: '.http',
  is_preconfigured,
});

const forbiddenError = (): Error =>
  Object.assign(new Error('Forbidden'), {
    name: 'HttpFetchError',
    request: {},
    response: { status: 403 },
  });

const notFoundError = (): Error =>
  Object.assign(new Error('Not Found'), {
    name: 'HttpFetchError',
    request: {},
    response: { status: 404 },
  });

const setup = ({
  connectors,
  assigned = connectors.map(({ id }) => id),
  fetchError,
  agentError,
  capabilities = { show: true, save: true, delete: true, execute: true },
  canUpdateAgent = true,
  canManageAgents = true,
  withTriggersActionsUi = true,
  ui = <SandboxConnectorsTable />,
  scans = [],
  anyRunning = false,
}: {
  connectors: SandboxConnector[];
  assigned?: string[];
  fetchError?: Error;
  agentError?: Error;
  capabilities?: { show?: boolean; save?: boolean; delete?: boolean; execute?: boolean };
  canUpdateAgent?: boolean;
  canManageAgents?: boolean;
  withTriggersActionsUi?: boolean;
  ui?: React.ReactElement;
  scans?: ReturnType<typeof makeConnectorScans>[];
  anyRunning?: boolean;
}) => {
  const fetch = jest.fn(async (route: string) =>
    route === 'GET /internal/nightshift/scans'
      ? { connectors: scans, any_running: anyRunning, any_failed_recently: false }
      : { connectors }
  );
  if (fetchError) fetch.mockRejectedValueOnce(fetchError);
  const agent = () => ({
    configuration: { connector_ids: assigned },
    permissions: { update_agent: canUpdateAgent },
  });
  const agents = {
    get: jest.fn(async () => agent()),
    addConnectorToAgent: jest.fn(async ({ connectorId }: { connectorId: string }) => {
      assigned = [...assigned, connectorId];
      return agent();
    }),
    removeConnectorFromAgent: jest.fn(async ({ connectorId }: { connectorId: string }) => {
      assigned = assigned.filter((id) => id !== connectorId);
      return agent();
    }),
  };
  if (agentError) agents.get.mockRejectedValueOnce(agentError);
  const http = { delete: jest.fn().mockResolvedValue({}) };
  const addSuccess = jest.fn();
  const addError = jest.fn();
  const getAddConnectorFlyout = jest.fn(() => <div data-test-subj="addConnectorFlyoutStub" />);
  const getEditConnectorFlyout = jest.fn(() => <div data-test-subj="editConnectorFlyoutStub" />);
  mockFetchConnector.mockResolvedValue({ id: 'github', actionTypeId: '.http', name: 'x' });
  mockUseKibana.mockReturnValue({
    services: {
      http,
      agentBuilder: { agents },
      notifications: { toasts: { addError, addSuccess } },
      application: {
        capabilities: {
          actions: capabilities,
          agentBuilder: { manageAgents: canManageAgents },
        },
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
      },
      nightshiftInvestigations: { investigationsClient: { fetch } },
      triggersActionsUi: withTriggersActionsUi
        ? {
            getAddConnectorFlyout,
            getEditConnectorFlyout,
            actionTypeRegistry: {
              has: (id: string) => id === '.http',
              get: () => ({ iconClass: 'globe', actionTypeTitle: 'HTTP' }),
            },
          }
        : undefined,
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </I18nProvider>
  );
  return {
    fetch,
    http,
    agents,
    addSuccess,
    addError,
    getAddConnectorFlyout,
    getEditConnectorFlyout,
  };
};

const expectRemoved = (agents: { removeConnectorFromAgent: jest.Mock }, connectorId: string) =>
  waitFor(() =>
    expect(agents.removeConnectorFromAgent).toHaveBeenCalledWith({
      agentId: 'nightshift.investigation',
      connectorId,
    })
  );

describe('SandboxConnectorsTable scans', () => {
  const githubConnector = (): SandboxConnector => ({
    id: 'gh',
    name: 'elastic read all .github',
    connector_type_id: '.github',
    is_preconfigured: false,
  });

  it('shows a readable type and a quiet status line under a scanned connector', async () => {
    setup({
      connectors: [githubConnector(), connector('plain')],
      scans: [makeConnectorScans(makeScan())],
    });
    const table = await screen.findByTestId('nightshiftSandboxConnectorsTable');
    expect(table).toHaveTextContent('GitHub');
    expect(await screen.findByTestId('nightshiftConnectorScan-gh')).toHaveTextContent(
      'Scanned 2 hours ago · 53 teams, 417 services'
    );
    expect(screen.queryByTestId('nightshiftConnectorScan-plain')).not.toBeInTheDocument();
  });

  it('rescans and stops through the scan routes', async () => {
    const { fetch } = setup({
      connectors: [githubConnector()],
      scans: [makeConnectorScans(makeScan({ state: 'running', counts: { repos: 120 } }))],
      anyRunning: true,
    });
    fireEvent.click(await screen.findByTestId('nightshiftConnectorStop-gh'));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        'POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop',
        expect.objectContaining({ params: { path: { source: 'github', scan_id: 'scan-1' } } })
      )
    );
  });

  it('starts a rescan for a finished scan', async () => {
    const { fetch } = setup({
      connectors: [githubConnector()],
      scans: [makeConnectorScans(makeScan())],
    });
    fireEvent.click(await screen.findByTestId('nightshiftConnectorRescan-gh'));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        'POST /internal/nightshift/sources/{source}/_scan',
        expect.objectContaining({
          params: { path: { source: 'github' }, body: { connector_id: 'gh' } },
        })
      )
    );
  });
});

describe('SandboxConnectorsTable', () => {
  it('lists the connectors assigned to the agent with their type and preconfigured badge', async () => {
    const { fetch, agents } = setup({
      connectors: [connector('github'), connector('telemetry', true), connector('unassigned')],
      assigned: ['github', 'telemetry'],
    });

    const table = await screen.findByTestId('nightshiftSandboxConnectorsTable');
    expect(table).toHaveTextContent('Connector github');
    expect(table).toHaveTextContent('Connector telemetry');
    expect(table).not.toHaveTextContent('Connector unassigned');
    expect(table).toHaveTextContent('HTTP');
    expect(screen.getAllByText('Preconfigured')).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/nightshift/sandbox_connectors',
      expect.anything()
    );
    expect(agents.get).toHaveBeenCalledWith('nightshift.investigation');
  });

  it('opens the edit flyout from the connector name', async () => {
    const { getEditConnectorFlyout } = setup({ connectors: [connector('github')] });

    fireEvent.click(await screen.findByTestId('nightshiftConnectorName-github'));

    expect(await screen.findByTestId('editConnectorFlyoutStub')).toBeInTheDocument();
    expect(mockFetchConnector).toHaveBeenCalledWith('github', expect.anything());
    expect(getEditConnectorFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ connector: expect.objectContaining({ id: 'github' }) })
    );
  });

  it('removes a connector from the agent without a success toast', async () => {
    const { agents, addSuccess } = setup({
      connectors: [connector('github'), connector('telemetry', true)],
    });

    fireEvent.click(await screen.findByTestId('nightshiftConnectorRemove-github'));

    await expectRemoved(agents, 'github');
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftConnectorRemove-github')).not.toBeInTheDocument()
    );
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('locks disable when the user cannot edit the agent', async () => {
    setup({ connectors: [connector('github')], canUpdateAgent: false });

    expect(await screen.findByTestId('nightshiftConnectorRemove-github')).toBeDisabled();
  });

  it('locks disable without the Agent Builder manage agents privilege', async () => {
    setup({ connectors: [connector('github')], canManageAgents: false });

    expect(await screen.findByTestId('nightshiftConnectorRemove-github')).toBeDisabled();
  });

  it('has no delete or test action; those live in Stack Management', async () => {
    setup({ connectors: [connector('github')] });

    await screen.findByTestId('nightshiftConnectorRemove-github');
    expect(screen.queryByTestId('nightshiftConnectorDelete-github')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftConnectorTest-github')).not.toBeInTheDocument();
  });

  it('reports an update that failed', async () => {
    const { agents, addError } = setup({ connectors: [connector('github')] });
    agents.removeConnectorFromAgent.mockRejectedValueOnce(forbiddenError());

    fireEvent.click(await screen.findByTestId('nightshiftConnectorRemove-github'));

    await waitFor(() =>
      expect(addError).toHaveBeenCalledWith(expect.any(Error), {
        title: 'Could not update the investigation agent',
      })
    );
  });

  it('shows an error with a retry when the connectors cannot be loaded', async () => {
    const { fetch } = setup({ connectors: [connector('github')], fetchError: forbiddenError() });

    expect(await screen.findByTestId('nightshiftSandboxConnectorsError')).toHaveTextContent(
      'Could not load the connectors.'
    );
    expect(screen.queryByTestId('nightshiftSandboxConnectorsEmpty')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('nightshiftSandboxConnectorsErrorRetry'));

    expect(await screen.findByText('Connector github')).toBeInTheDocument();
    expect(
      fetch.mock.calls.filter(([route]) => route === 'GET /internal/nightshift/sandbox_connectors')
    ).toHaveLength(2);
  });

  it('points to onboarding when Nightshift is not enabled in the space', async () => {
    setup({ connectors: [connector('github')], agentError: notFoundError() });

    expect(await screen.findByTestId('nightshiftSandboxConnectorsNotEnabled')).toHaveTextContent(
      'Elastic nightshift is not enabled in this space yet.'
    );
    expect(screen.getByTestId('nightshiftSandboxConnectorsEnableLink')).toHaveAttribute(
      'href',
      '/app/nightshift/?onboarding=1'
    );
    expect(screen.queryByTestId('nightshiftSandboxConnectorsError')).not.toBeInTheDocument();
  });

  it('shows an error with a retry when the agent cannot be loaded', async () => {
    const { agents } = setup({ connectors: [connector('github')], agentError: forbiddenError() });

    expect(await screen.findByTestId('nightshiftSandboxConnectorsError')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('nightshiftSandboxConnectorsErrorRetry'));

    expect(await screen.findByText('Connector github')).toBeInTheDocument();
    // The assistant lookup of the ask hook also calls get; count the investigator's own loads.
    expect(
      (agents.get.mock.calls as unknown[][]).filter(([id]) => id === 'nightshift.investigation')
    ).toHaveLength(2);
  });
});

describe('ManageConnectorsMenu', () => {
  it('links to the connectors management page', async () => {
    setup({ connectors: [], ui: <ManageConnectorsMenu /> });

    fireEvent.click(screen.getByTestId('nightshiftConnectorsMenuButton'));
    expect(await screen.findByTestId('nightshiftManageConnectorsLink')).toHaveAttribute(
      'href',
      '/app/management/insightsAndAlerting/triggersActionsConnectors'
    );
  });

  it('is hidden when the user cannot see connectors', () => {
    setup({ connectors: [], capabilities: { show: false }, ui: <ManageConnectorsMenu /> });

    expect(screen.queryByTestId('nightshiftConnectorsMenuButton')).not.toBeInTheDocument();
  });
});
