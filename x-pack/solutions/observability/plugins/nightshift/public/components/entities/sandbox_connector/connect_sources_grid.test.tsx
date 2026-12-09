/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ActionType } from '@kbn/actions-types';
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

  describe('Sync now on a PagerDuty card', () => {
    const summary = {
      teams_read: 53,
      services_read: 417,
      teams_created: 89,
      services_linked: 300,
      errors: 0,
    };
    const setupSync = (importResult: () => Promise<unknown>) => {
      const services = mockKibanaServices({
        types: [actionType('.http')],
        connectors: [
          sandboxConnector('pd-old', { name: 'PagerDuty old' }),
          sandboxConnector('pd1', { name: 'PagerDuty' }),
        ],
        assigned: ['pd1'],
      });
      const fetchOthers = services.fetch.getMockImplementation()!;
      services.fetch.mockImplementation(async (endpoint: string) =>
        endpoint.endsWith('/_import') ? importResult() : fetchOthers(endpoint)
      );
      renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);
      return services;
    };

    it('runs the PagerDuty import with the connector the agent uses and says what it found', async () => {
      const { fetch, toasts } = setupSync(async () => summary);

      fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-sync'));

      await waitFor(() => expect(toasts.addSuccess).toHaveBeenCalled());
      expect(fetch).toHaveBeenCalledWith('POST /internal/nightshift/pagerduty/_import', {
        params: { body: { connector_id: 'pd1' } },
        signal: null,
      });
      expect(toasts.addSuccess.mock.calls[0][0].text).toContain(
        'Found 53 teams and 417 services; 89 new team suggestions'
      );
      expect(await screen.findByTestId('nightshift-http-pagerduty-lastSync')).toBeInTheDocument();
    });

    it('shows a clear error when the import fails, for example on a bad key', async () => {
      const { toasts } = setupSync(async () => {
        throw new Error('PagerDuty answered with HTTP 401');
      });

      fireEvent.click(await screen.findByTestId('nightshift-http-pagerduty-sync'));

      await waitFor(() => expect(toasts.addError).toHaveBeenCalled());
      expect(toasts.addError.mock.calls[0][1].title).toContain('Check the API key');
    });
  });

  it('uses the PagerDuty connector type, not the HTTP preset, once it is offered', async () => {
    const services = mockKibanaServices({
      types: [
        actionType('.http'),
        actionType('.pagerduty_mcp', { source: 'spec', name: 'PagerDuty', description: 'On call' }),
      ],
      connectors: [sandboxConnector('pd-native', { connector_type_id: '.pagerduty_mcp' })],
      assigned: ['pd-native'],
    });
    const fetchOthers = services.fetch.getMockImplementation()!;
    services.fetch.mockImplementation(async (endpoint: string) =>
      endpoint.endsWith('/_import')
        ? { teams_read: 1, services_read: 2, teams_created: 1, services_linked: 2, errors: 0 }
        : fetchOthers(endpoint)
    );
    renderWithProviders(<ConnectSourcesGrid filter={isAdditionalType} ebtElement="test" />);

    await screen.findByTestId('nightshiftConnectSourcesGrid');
    expect(cardIds()).toEqual(['.pagerduty_mcp-card', 'nightshift-http-rootly-card']);

    fireEvent.click(screen.getByTestId('.pagerduty_mcp-sync'));

    await waitFor(() =>
      expect(services.fetch).toHaveBeenCalledWith('POST /internal/nightshift/pagerduty/_import', {
        params: { body: { connector_id: 'pd-native' } },
        signal: null,
      })
    );
  });

  it('shows no Sync now before a PagerDuty connector exists', async () => {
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
