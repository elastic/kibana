/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { createConfigurationMock } from './mock/plugin_configuration';
import { createStartServices } from './mock/fleet_start_services';
import type { FleetAppServices } from './applications/integrations/embedded_provider';

import { createAddIntegrationModalStart } from './lazy_add_integration_modal';

let mockChunkLoadFails = false;
const mockAddIntegrationModalBody = jest.fn();
const mockNavigateToSelection = jest.fn();

// A getter, so a test can make the chunk fail to load after the module mock is cached.
jest.mock('./applications/integrations', () => ({
  __esModule: true,
  get AddIntegrationModalBody() {
    if (mockChunkLoadFails) {
      throw new Error('Loading chunk fleet-integrations-app failed');
    }
    return (props: Record<string, unknown>) => {
      mockAddIntegrationModalBody(props);
      return <div data-test-subj="addIntegrationModalBody" />;
    };
  },
  navigateToSelection: (...args: unknown[]) => mockNavigateToSelection(...args),
}));

describe('createAddIntegrationModalStart', () => {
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

  const renderModal = ({ Component: Modal } = createAddIntegrationModalStart(services)) =>
    render(
      <I18nProvider>
        <Modal initialSearch="nginx" onSelect={onSelect} onClose={onClose} />
      </I18nProvider>
    );

  describe('useIsEnabled', () => {
    it('follows the feature flag', () => {
      const { useIsEnabled } = createAddIntegrationModalStart(services);

      useBooleanValue.mockReturnValue(false);
      const { result, rerender } = renderHook(() => useIsEnabled());
      expect(result.current).toBe(false);
      expect(useBooleanValue).toHaveBeenCalledWith('fleet.enablePortableAddIntegrations', false);

      useBooleanValue.mockReturnValue(true);
      rerender();
      expect(result.current).toBe(true);
    });
  });

  describe('Component', () => {
    it('renders nothing when the feature flag is off', () => {
      useBooleanValue.mockReturnValue(false);

      const { container } = renderModal();

      expect(container).toBeEmptyDOMElement();
    });

    it('shows the modal and its title while the body loads, then the body with the host props and Fleet services', async () => {
      renderModal();

      const modal = screen.getByTestId('fleetAddIntegrationModal');
      expect(screen.getByRole('dialog', { name: 'Add integration' })).toBe(modal);
      expect(screen.getByTestId('fleetAddIntegrationModalLoading')).toBeInTheDocument();

      expect(await screen.findByTestId('addIntegrationModalBody')).toBeInTheDocument();
      // The same modal stays mounted: only its body changed.
      expect(screen.getByTestId('fleetAddIntegrationModal')).toBe(modal);
      expect(screen.queryByTestId('fleetAddIntegrationModalLoading')).not.toBeInTheDocument();
      expect(mockAddIntegrationModalBody).toHaveBeenCalledWith({
        initialSearch: 'nginx',
        onSelect,
        services,
      });
    });

    it('calls onClose from the close button and on Escape, even while loading', () => {
      renderModal();

      fireEvent.click(screen.getByLabelText('Closes this modal window'));
      fireEvent.keyDown(screen.getByTestId('fleetAddIntegrationModal'), { key: 'Escape' });

      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('does not reload the body when the host re-renders', async () => {
      const modalStart = createAddIntegrationModalStart(services);
      const { Component: Modal } = modalStart;
      const { rerender } = renderModal({ ...modalStart, useIsEnabled: () => true });
      await screen.findByTestId('addIntegrationModalBody');

      rerender(
        <I18nProvider>
          <Modal onSelect={onSelect} onClose={onClose} />
        </I18nProvider>
      );

      expect(screen.getByTestId('addIntegrationModalBody')).toBeInTheDocument();
      expect(screen.queryByTestId('fleetAddIntegrationModalLoading')).not.toBeInTheDocument();
    });

    it('shows an error callout in the modal when the chunk fails to load', async () => {
      mockChunkLoadFails = true;
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      renderModal();
      const modal = screen.getByTestId('fleetAddIntegrationModal');

      expect(await screen.findByTestId('fleetAddIntegrationModalLoadError')).toBeInTheDocument();
      expect(screen.getByTestId('fleetAddIntegrationModal')).toBe(modal);
      expect(screen.queryByTestId('addIntegrationModalBody')).not.toBeInTheDocument();
      consoleError.mockRestore();
    });
  });

  describe('navigateToSelection', () => {
    const selection = { pkgName: 'nginx', pkgVersion: '1.0.0' };
    const returnTo = { appId: 'home', path: '#/' };

    it('navigates with the application service', async () => {
      mockNavigateToSelection.mockResolvedValue(undefined);
      const { navigateToSelection } = createAddIntegrationModalStart(services);

      await navigateToSelection(selection, returnTo);

      expect(mockNavigateToSelection).toHaveBeenCalledWith(
        startServices.application,
        selection,
        returnTo
      );
      expect(startServices.notifications.toasts.addError).not.toHaveBeenCalled();
    });

    it('shows an error toast instead of rejecting when navigation fails', async () => {
      const error = new Error('navigation failed');
      mockNavigateToSelection.mockRejectedValue(error);
      const { navigateToSelection } = createAddIntegrationModalStart(services);

      await expect(navigateToSelection(selection, returnTo)).resolves.toBeUndefined();

      expect(startServices.notifications.toasts.addError).toHaveBeenCalledWith(error, {
        title: 'Unable to open the integration',
      });
    });
  });
});
