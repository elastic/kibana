/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ActionType } from '@kbn/actions-types';
import { fetchConnector } from '@kbn/alerts-ui-shared/src/common/apis/fetch_connector';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { ConnectSourcesGrid, isAdditionalType, isTelemetryType } from './connect_sources_grid';
import {
  actionType,
  httpError,
  mockKibanaServices,
  renderWithProviders,
  sandboxConnector,
} from '../../../data/sandbox_connectors/test_utils';

jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('@kbn/alerts-ui-shared/src/common/apis/fetch_connector', () => ({
  fetchConnector: jest.fn(),
}));
const mockFetchConnector = fetchConnector as jest.Mock;

const setup = ({
  types,
  connectors,
  filter = isAdditionalType,
  trailing,
  canSave = true,
  canUpdateAgent = true,
  typesError,
}: {
  types: ActionType[];
  connectors?: SandboxConnector[];
  filter?: (actionTypeId: string) => boolean;
  trailing?: React.ReactNode;
  canSave?: boolean;
  canUpdateAgent?: boolean;
  typesError?: Error;
}) => {
  const services = mockKibanaServices({
    types,
    connectors,
    capabilities: { save: canSave },
    canUpdateAgent,
  });
  if (typesError) services.fetchConnectorTypes.mockRejectedValueOnce(typesError);
  renderWithProviders(<ConnectSourcesGrid filter={filter} trailing={trailing} ebtElement="test" />);
  return services;
};

const githubCard = () => screen.findByRole('button', { name: /Type \.github/ });
const cardIds = () => screen.getAllByRole('listitem').map((card) => card.dataset.testSubj);

describe('ConnectSourcesGrid', () => {
  const allTypes = () => [
    actionType('.github'),
    actionType('.http'),
    actionType('.new_relic', { source: 'spec', name: 'New Relic', description: 'APM and more' }),
    actionType('.elasticsearch', {
      source: 'spec',
      name: 'External Elasticsearch',
      description: 'Search a remote cluster',
    }),
  ];

  it('shows External Elasticsearch and New Relic as the telemetry sources', async () => {
    setup({ types: allTypes(), filter: isTelemetryType });

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual(['.new_relic-card', '.elasticsearch-card']);
    expect(screen.getByTestId('.new_relic-card')).toHaveTextContent('APM and more');
    expect(screen.getByTestId('.elasticsearch-card')).toHaveTextContent('External Elasticsearch');
  });

  it('shows the other sandbox-capable types as additional sources, without the HTTP card', async () => {
    setup({ types: allTypes(), filter: isAdditionalType });

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual([
      '.github-card',
      'nightshift-http-pagerduty-card',
      'nightshift-http-rootly-card',
    ]);
    expect(screen.getByTestId('.github-card')).toHaveTextContent('Repos');
  });

  it('shows PagerDuty and Rootly cards counting the HTTP connectors named after them', async () => {
    mockKibanaServices({
      types: [actionType('.http')],
      connectors: [
        sandboxConnector('pd1', { name: 'PagerDuty' }),
        sandboxConnector('pd2', { name: 'pagerduty-eu' }),
        sandboxConnector('r1', { name: 'Rootly' }),
        sandboxConnector('h1', { name: 'acme-sre' }),
      ],
      assigned: ['pd1', 'pd2', 'h1'],
    });
    renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual(['nightshift-http-pagerduty-card', 'nightshift-http-rootly-card']);
    expect(screen.getByTestId('nightshift-http-pagerduty-connectorCount')).toHaveTextContent(
      '2 connectors'
    );
    expect(screen.queryByTestId('nightshift-http-rootly-connectorCount')).not.toBeInTheDocument();
  });

  it('opens the PagerDuty form, not the generic HTTP flyout, from Connect', async () => {
    const { getAddConnectorFlyout } = setup({ types: [actionType('.http')] });

    fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-connect'));

    expect(await screen.findByTestId('nightshift-http-pagerduty-flyout')).toBeInTheDocument();
    expect(screen.getByTestId('nightshift-http-pagerduty-name')).toHaveValue('PagerDuty');
    expect(getAddConnectorFlyout).not.toHaveBeenCalled();
  });

  describe('Scan status on a PagerDuty card', () => {
    const scanStatus = (overrides: Record<string, unknown> = {}) => ({
      scan_id: 's1',
      source: 'pagerduty',
      connector_id: 'pd1',
      state: 'running',
      counts: {
        teams: 12,
        services: 40,
        services_needing_owner: 0,
        repos: 0,
        incidents: 0,
        escalation_policies: 0,
        wiki_pages: 0,
      },
      truncated: false,
      started_at: '2026-12-01T00:00:00Z',
      ...overrides,
    });
    const setupSync = (scan?: () => unknown) => {
      const services = mockKibanaServices({
        types: [actionType('.http')],
        connectors: [
          sandboxConnector('pd-old', { name: 'PagerDuty old' }),
          sandboxConnector('pd1', { name: 'PagerDuty' }),
        ],
        assigned: ['pd1'],
      });
      if (scan) {
        services.fetchScan.mockImplementation(async (endpoint: string) =>
          endpoint.startsWith('POST') ? { started: true, status: scan() } : { status: scan() }
        );
      }
      renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);
      return services;
    };

    it('has no Sync now button, and no scan line before one has run', async () => {
      const { fetchScan } = setupSync();
      await screen.findByTestId('nightshift-http-pagerduty-card');
      await waitFor(() => expect(fetchScan).toHaveBeenCalled());

      expect(screen.queryByTestId('nightshift-http-pagerduty-sync')).not.toBeInTheDocument();
      expect(screen.queryByText('Sync now')).not.toBeInTheDocument();
      expect(screen.queryByTestId('nightshift-http-pagerduty-scanRunning')).not.toBeInTheDocument();
      expect(
        fetchScan.mock.calls.filter(([endpoint]) => (endpoint as string).startsWith('POST'))
      ).toHaveLength(0);
    });

    it('shows the running scan with what it has found so far', async () => {
      setupSync(() => scanStatus());

      expect(await screen.findByTestId('nightshift-http-pagerduty-scanRunning')).toHaveTextContent(
        'Scanning… 12 teams, 40 services so far'
      );
      expect(screen.getByTestId('nightshift-http-pagerduty-scanTrack')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshift-http-pagerduty-sync')).not.toBeInTheDocument();
    });

    it('shows what a finished scan found with a link to review it', async () => {
      setupSync(() =>
        scanStatus({
          state: 'done',
          finished_at: '2026-12-01T00:01:00Z',
          counts: { ...scanStatus().counts, teams: 53, services: 417 },
        })
      );

      expect(await screen.findByTestId('nightshift-http-pagerduty-scanDone')).toHaveTextContent(
        'Found 53 teams, 417 services'
      );
      expect(screen.getByTestId('nightshift-http-pagerduty-scanReview')).toBeInTheDocument();
    });

    it('says why a scan failed, for example a bad key', async () => {
      setupSync(() =>
        scanStatus({ state: 'failed', error: 'Check the API key: the source did not accept it.' })
      );

      expect(await screen.findByTestId('nightshift-http-pagerduty-scanFailed')).toHaveTextContent(
        'Check the API key'
      );
    });

    it('retries the failed connector from the card, and opens its edit form for a rejected key', async () => {
      const failed = () =>
        scanStatus({ state: 'failed', error: 'Check the API key: the source did not accept it.' });
      const { fetchScan, getEditConnectorFlyout } = setupSync(failed);
      mockFetchConnector.mockResolvedValue({ id: 'pd1', actionTypeId: '.http', name: 'PagerDuty' });

      fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-scanRetry'));

      await waitFor(() =>
        expect(fetchScan).toHaveBeenCalledWith('POST /internal/nightshift/sources/{source}/_scan', {
          params: { path: { source: 'pagerduty' }, body: { connector_id: 'pd1' } },
          signal: null,
        })
      );

      fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-scanEditConnector'));
      expect(await screen.findByTestId('editConnectorFlyoutStub')).toBeInTheDocument();
      expect(mockFetchConnector).toHaveBeenCalledWith('pd1', expect.anything());
      expect(getEditConnectorFlyout).toHaveBeenCalled();
    });

    it('shows Starting scan… on the card while a retry is on its way', async () => {
      const { fetchScan } = setupSync(() =>
        scanStatus({ state: 'failed', error: 'The source is rate limiting requests.' })
      );
      fetchScan.mockImplementation(async (endpoint: string) =>
        endpoint.startsWith('POST')
          ? new Promise(() => {})
          : { status: scanStatus({ state: 'failed', error: 'x' }) }
      );

      fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-scanRetry'));

      expect(await screen.findByTestId('nightshift-http-pagerduty-scanStarting')).toHaveTextContent(
        'Starting scan…'
      );
    });
  });

  it('uses the PagerDuty connector type, not the HTTP preset, once it is offered', async () => {
    mockKibanaServices({
      types: [
        actionType('.http'),
        actionType('.pagerduty_mcp', { source: 'spec', name: 'PagerDuty', description: 'On call' }),
      ],
      connectors: [sandboxConnector('pd-native', { connector_type_id: '.pagerduty_mcp' })],
      assigned: ['pd-native'],
    });
    renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual(['.pagerduty_mcp-card', 'nightshift-http-rootly-card']);
  });

  it('shows no Sync now on a PagerDuty card, with or without a connector', async () => {
    setup({ types: [actionType('.http')] });

    expect(await screen.findByTestId('nightshift-http-pagerduty-connect')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshift-http-pagerduty-sync')).not.toBeInTheDocument();
  });

  it('shows no PagerDuty or Rootly card without the HTTP type', async () => {
    setup({ types: [actionType('.github')] });

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual(['.github-card']);
  });

  it('lists every connector of the type in its card, preconfigured ones included', async () => {
    setup({
      types: [actionType('.github')],
      connectors: [
        sandboxConnector('telemetry', {
          name: 'Elasticsearch telemetry',
          connector_type_id: '.github',
          is_preconfigured: true,
        }),
        sandboxConnector('other', { connector_type_id: '.github' }),
      ],
      filter: isAdditionalType,
    });

    fireEvent.click(await screen.findByTestId('.github-connect'));

    await screen.findByTestId('.github-connectPopover');
    expect(screen.getByTestId('nightshiftConnectorListItem-telemetry')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftConnectorListItem-other')).toBeInTheDocument();
  });

  it('ends the grid with the trailing card, even without a type to show', async () => {
    setup({ types: [], filter: isTelemetryType, trailing: <div data-test-subj="trailingCard" /> });

    expect(await screen.findByTestId('trailingCard')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftConnectSourcesGrid')).toBeInTheDocument();
  });

  it('opens the flyout preselected to the card type, then assigns the connector to the agent', async () => {
    const { getAddConnectorFlyout, agents } = setup({ types: [actionType('.github')] });

    fireEvent.click(await githubCard());

    expect(await screen.findByTestId('addConnectorFlyoutStub')).toBeInTheDocument();
    const props = (getAddConnectorFlyout.mock.calls as unknown as Array<[unknown]>)[0][0] as {
      initialConnector: { actionTypeId: string; authMode?: string };
      onConnectorCreated: (connector: { id: string; name: string }) => void;
    };
    expect(props.initialConnector).toEqual({ actionTypeId: '.github', authMode: 'shared' });
    props.onConnectorCreated({ id: 'gh', name: 'gh' });
    await waitFor(() =>
      expect(agents.addConnectorToAgent).toHaveBeenCalledWith({
        agentId: 'nightshift.investigation',
        connectorId: 'gh',
      })
    );
  });

  const scanPosts = (fetch: jest.Mock) =>
    fetch.mock.calls.filter(
      ([endpoint]: [string]) => endpoint.startsWith('POST') && endpoint.includes('_scan')
    );

  const createThroughFlyout = async (typeId: string, name: string, connectorId: string) => {
    const services = setup({
      types: [actionType(typeId, { source: 'spec', name })],
      filter: () => true,
    });
    fireEvent.click(await screen.findByTestId(`${typeId}-connect`));
    await screen.findByTestId('addConnectorFlyoutStub');
    const props = (
      services.getAddConnectorFlyout.mock.calls as unknown as Array<[unknown]>
    )[0][0] as {
      onConnectorCreated: (connector: { id: string; name: string }) => void;
    };
    act(() => props.onConnectorCreated({ id: connectorId, name }));
    return services;
  };

  it.each([
    ['.github', 'github', 'GitHub'],
    ['.rootly', 'rootly', 'Rootly'],
    ['.pagerduty_mcp', 'pagerduty', 'PagerDuty'],
  ])(
    'starts the first scan of the native %s form once, right after the connector is created',
    async (typeId, source, name) => {
      const { fetch } = await createThroughFlyout(typeId, name, 'new-id');

      await waitFor(() =>
        expect(fetch).toHaveBeenCalledWith('POST /internal/nightshift/sources/{source}/_scan', {
          params: { path: { source }, body: { connector_id: 'new-id' } },
          signal: null,
        })
      );
      expect(scanPosts(fetch)).toHaveLength(1);
    }
  );

  it('assigns the new connector to the agent and shows Starting scan until a status arrives', async () => {
    const services = mockKibanaServices({ types: [actionType('.github')] });
    services.fetchScan.mockImplementation((endpoint: string) =>
      endpoint.startsWith('POST') ? new Promise(() => {}) : Promise.resolve({ status: null })
    );
    renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);
    fireEvent.click(await screen.findByTestId('.github-connect'));
    await screen.findByTestId('addConnectorFlyoutStub');
    const props = (
      services.getAddConnectorFlyout.mock.calls as unknown as Array<[unknown]>
    )[0][0] as {
      onConnectorCreated: (connector: { id: string; name: string }) => void;
    };
    act(() => props.onConnectorCreated({ id: 'gh', name: 'gh' }));

    expect(await screen.findByTestId('.github-scanStarting')).toHaveTextContent('Starting scan…');
    await waitFor(() =>
      expect(services.agents.addConnectorToAgent).toHaveBeenCalledWith({
        agentId: 'nightshift.investigation',
        connectorId: 'gh',
      })
    );
  });

  it('does not start a scan for a connector type that has none', async () => {
    const { fetch } = await createThroughFlyout('.new_relic', 'New Relic', 'nr');
    expect(scanPosts(fetch)).toHaveLength(0);
  });

  it('starts no scan, and has no Sync now, for a GitHub card that already has a connector', async () => {
    const { fetch, fetchConnectors } = setup({
      types: [actionType('.github')],
      connectors: [sandboxConnector('gh', { connector_type_id: '.github' })],
    });

    await screen.findByTestId('.github-card');
    await waitFor(() => expect(fetchConnectors).toHaveBeenCalled());
    expect(scanPosts(fetch)).toHaveLength(0);
    expect(screen.queryByTestId('.github-sync')).not.toBeInTheDocument();
  });

  it('disables the card when the license does not allow the type', async () => {
    setup({ types: [actionType('.github', { enabledInLicense: false })] });

    expect(await githubCard()).toBeDisabled();
  });

  it('shows an error with a retry when the connector types cannot be loaded', async () => {
    const { fetchConnectorTypes } = setup({
      types: [actionType('.github')],
      typesError: httpError(403),
    });

    expect(await screen.findByTestId('nightshiftConnectSourcesError')).toHaveTextContent(
      'Could not load the connector types.'
    );
    expect(screen.queryByTestId('nightshiftConnectSourcesGrid')).not.toBeInTheDocument();

    const callsBeforeRetry = fetchConnectorTypes.mock.calls.length;
    fireEvent.click(screen.getByTestId('nightshiftConnectSourcesErrorRetry'));

    expect(await githubCard()).toBeInTheDocument();
    expect(fetchConnectorTypes).toHaveBeenCalledTimes(callsBeforeRetry + 1);
  });

  it('disables the card when the user cannot create connectors', async () => {
    setup({ types: [actionType('.github')], canSave: false });

    expect(await githubCard()).toBeDisabled();
  });

  it('disables the card when the user cannot edit the investigation agent', async () => {
    setup({ types: [actionType('.github')], canUpdateAgent: false });

    expect(await githubCard()).toBeDisabled();
  });

  it('renders nothing when the group has no type and nothing trails', async () => {
    setup({ types: [actionType('.github')], filter: isTelemetryType });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('nightshiftConnectSourcesGrid')).not.toBeInTheDocument();
  });
});
