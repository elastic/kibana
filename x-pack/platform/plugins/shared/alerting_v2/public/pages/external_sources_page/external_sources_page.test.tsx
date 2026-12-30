/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { ListExternalSourceTypesResponse } from '@kbn/alerting-v2-schemas';
import { createTestQueryClient, ListPageTestProviders } from '../../test_utils/test_providers';
import { ExternalSourcesPage } from './external_sources_page';

jest.mock('../../hooks/use_fetch_external_sources', () => ({
  useFetchExternalSources: () => ({ data: [], isLoading: false, error: null }),
}));

const mockPrivileges = { canWriteAlerts: true, canCreateConnectors: true };

const availableTypes: ListExternalSourceTypesResponse = {
  inbound_events_enabled: true,
  types: [
    {
      type: 'datadog',
      connector_type_id: '.datadog',
      available: true,
      minimum_license_required: 'enterprise',
      checks: {
        connector_type_registered: true,
        enabled_in_config: true,
        enabled_in_license: true,
      },
    },
  ],
};

const unavailableTypes: ListExternalSourceTypesResponse = {
  inbound_events_enabled: true,
  types: [
    {
      ...availableTypes.types[0],
      available: false,
      checks: {
        connector_type_registered: true,
        enabled_in_config: true,
        enabled_in_license: false,
      },
    },
  ],
};

const mockTypeAvailability: { data: ListExternalSourceTypesResponse | undefined } = {
  data: availableTypes,
};

jest.mock('../../hooks/use_fetch_external_source_types', () => ({
  useFetchExternalSourceTypes: () => mockTypeAvailability,
}));

jest.mock('../../hooks/use_can_create_external_source', () => ({
  ...jest.requireActual('../../hooks/use_can_create_external_source'),
  useCanCreateExternalSource: () => mockPrivileges,
}));

jest.mock('../../components/external_sources/external_sources_table', () => ({
  ExternalSourcesTable: () => <div data-test-subj="mockExternalSourcesTable" />,
}));

jest.mock('../../components/external_source_form/external_source_flyout', () => ({
  ExternalSourceFlyout: ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => (
    <div data-test-subj="mockExternalSourceFlyout">
      <button type="button" data-test-subj="mockFlyoutClose" onClick={onClose}>
        close
      </button>
      <button type="button" data-test-subj="mockFlyoutDone" onClick={onDone}>
        done
      </button>
    </div>
  ),
}));

const renderPage = () => {
  render(
    <ListPageTestProviders queryClient={createTestQueryClient()}>
      <ExternalSourcesPage />
    </ListPageTestProviders>
  );
};

describe('ExternalSourcesPage', () => {
  afterEach(() => {
    mockTypeAvailability.data = availableTypes;
  });

  // `AppHeader` renders its menu behind a `React.lazy` boundary: resolve it once here so every test can query the menu synchronously.
  beforeAll(async () => {
    renderPage();
    await screen.findByTestId('connectExternalSourceButton');
    cleanup();
  }, 60_000);

  it('renders the sources table, the experimental badge, and no flyout until asked', () => {
    renderPage();

    expect(screen.getByTestId('mockExternalSourcesTable')).toBeInTheDocument();
    expect(screen.getByTestId('appHeaderTitle')).toHaveTextContent('External sources');
    expect(screen.getByTestId('alertingV2ExperimentalBadge')).toHaveTextContent('Experimental');
    expect(screen.getByTestId('connectExternalSourceButton')).toHaveTextContent('Connect source');
    expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();
  });

  it('opens the flyout from the Connect source button', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));

    expect(screen.getByTestId('mockExternalSourceFlyout')).toBeInTheDocument();
  });

  it('closes the flyout when it is dismissed', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));
    fireEvent.click(screen.getByTestId('mockFlyoutClose'));

    expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();
  });

  it('closes the flyout when a source was connected', () => {
    renderPage();

    fireEvent.click(screen.getByTestId('connectExternalSourceButton'));
    fireEvent.click(screen.getByTestId('mockFlyoutDone'));

    expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();
  });

  describe('when no external source type is available', () => {
    it('disables Connect source and does not open the flyout', async () => {
      mockTypeAvailability.data = unavailableTypes;
      renderPage();

      const button = screen.getByTestId('connectExternalSourceButton');
      expect(button).toBeDisabled();

      fireEvent.click(button);
      expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();

      fireEvent.mouseOver(button);
      expect(await screen.findByText('No external source type is available')).toBeInTheDocument();
      expect(
        screen.getByText('None of the external source types can be created on this cluster.')
      ).toBeInTheDocument();
    });

    it('leaves Connect source enabled while availability is unknown', () => {
      mockTypeAvailability.data = undefined;
      renderPage();

      expect(screen.getByTestId('connectExternalSourceButton')).toBeEnabled();
    });
  });

  describe('without the privileges to connect a source', () => {
    afterEach(() => {
      mockPrivileges.canWriteAlerts = true;
      mockPrivileges.canCreateConnectors = true;
    });

    it('disables Connect source and does not open the flyout', () => {
      mockPrivileges.canCreateConnectors = false;
      renderPage();

      const button = screen.getByTestId('connectExternalSourceButton');
      expect(button).toBeDisabled();

      fireEvent.click(button);
      expect(screen.queryByTestId('mockExternalSourceFlyout')).not.toBeInTheDocument();
    });

    it.each([
      [
        'the connectors privilege',
        { canWriteAlerts: true, canCreateConnectors: false },
        'Actions and Connectors: All',
      ],
      ['the alerts privilege', { canWriteAlerts: false, canCreateConnectors: true }, 'Alerts: All'],
      [
        'both privileges',
        { canWriteAlerts: false, canCreateConnectors: false },
        'Alerts: All, Actions and Connectors: All',
      ],
    ])(
      'explains the privileges and names only the missing ones when missing %s',
      async (_label, privileges, missing) => {
        Object.assign(mockPrivileges, privileges);
        renderPage();

        fireEvent.mouseOver(screen.getByTestId('connectExternalSourceButton'));

        expect(
          await screen.findByText(
            `External sources use connectors to receive events from 3rd party platforms and write alerts. Ask your administrator for: ${missing}`
          )
        ).toBeInTheDocument();
        expect(
          screen.getByText('You need more privileges to connect a source')
        ).toBeInTheDocument();
      }
    );
  });
});
