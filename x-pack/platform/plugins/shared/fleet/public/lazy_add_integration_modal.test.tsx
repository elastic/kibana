/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { createConfigurationMock } from './mock/plugin_configuration';
import { createStartServices } from './mock/fleet_start_services';
import type { FleetAppServices } from './applications/integrations/embedded_provider';

import { createLazyAddIntegrationModal } from './lazy_add_integration_modal';

let mockChunkLoadFails = false;
const mockAddIntegrationModal = jest.fn();

// A getter, so a test can make the chunk fail to load after the module mock is cached.
jest.mock('./applications/integrations', () => ({
  __esModule: true,
  get AddIntegrationModal() {
    if (mockChunkLoadFails) {
      throw new Error('Loading chunk fleet-integrations-app failed');
    }
    return (props: Record<string, unknown>) => {
      mockAddIntegrationModal(props);
      return <div data-test-subj="addIntegrationModal" />;
    };
  },
}));

describe('createLazyAddIntegrationModal', () => {
  const startServices = createStartServices();
  const services: FleetAppServices = {
    startServices,
    config: createConfigurationMock(),
    kibanaVersion: '9.4.0',
    extensions: {},
  };
  const useBooleanValue = startServices.featureFlags.useBooleanValue as jest.Mock;
  const onClose = jest.fn();
  const onSelect = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockChunkLoadFails = false;
    useBooleanValue.mockReturnValue(true);
  });

  const renderModal = (Modal = createLazyAddIntegrationModal(services)) =>
    render(
      <I18nProvider>
        <Modal hostLabel="Streams" initialSearch="nginx" onSelect={onSelect} onClose={onClose} />
      </I18nProvider>
    );

  it('renders nothing when the feature flag is off', () => {
    useBooleanValue.mockReturnValue(false);

    const { container } = renderModal();

    expect(useBooleanValue).toHaveBeenCalledWith('fleet.enablePortableAddIntegrations', false);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a loading modal, then the modal with the host props and Fleet services', async () => {
    renderModal();

    expect(screen.getByTestId('fleetAddIntegrationModalLoading')).toBeInTheDocument();
    expect(await screen.findByTestId('addIntegrationModal')).toBeInTheDocument();
    expect(mockAddIntegrationModal).toHaveBeenCalledWith({
      hostLabel: 'Streams',
      initialSearch: 'nginx',
      onSelect,
      onClose,
      services,
    });
  });

  it('does not reload the modal when the host re-renders', async () => {
    const Modal = createLazyAddIntegrationModal(services);
    const { rerender } = renderModal(Modal);
    await screen.findByTestId('addIntegrationModal');

    rerender(
      <I18nProvider>
        <Modal onSelect={onSelect} onClose={onClose} />
      </I18nProvider>
    );

    expect(screen.getByTestId('addIntegrationModal')).toBeInTheDocument();
    expect(screen.queryByTestId('fleetAddIntegrationModalLoading')).not.toBeInTheDocument();
  });

  it('shows an error callout when the chunk fails to load', async () => {
    mockChunkLoadFails = true;
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

    renderModal();

    expect(await screen.findByTestId('fleetAddIntegrationModalLoadError')).toBeInTheDocument();
    expect(screen.queryByTestId('addIntegrationModal')).not.toBeInTheDocument();
    consoleError.mockRestore();
  });
});
