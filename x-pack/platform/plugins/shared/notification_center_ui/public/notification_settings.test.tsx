/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import {
  DISABLED_NAMESPACES_KEY,
  NOTIFICATION_NAMESPACES,
} from '@kbn/notification-center-plugin/common';
import { NotificationSettings } from './notification_settings';

const renderSettings = ({
  uiEnabled = true,
  canShow = true,
  storageAvailable = true,
  stored = [] as string[],
  loadError = false,
}: {
  uiEnabled?: boolean;
  canShow?: boolean;
  storageAvailable?: boolean;
  stored?: string[];
  loadError?: boolean;
} = {}) => {
  const coreStart = coreMock.createStart();
  Object.assign(coreStart.application.capabilities, {
    notificationCenter: { show: canShow },
  });
  (coreStart.featureFlags.useBooleanValue as jest.Mock).mockReturnValue(uiEnabled);
  (coreStart.userStorage.isAvailable as jest.Mock).mockReturnValue(storageAvailable);
  if (loadError) {
    (coreStart.userStorage.get as jest.Mock).mockRejectedValue(new Error('storage down'));
  } else {
    (coreStart.userStorage.get as jest.Mock).mockResolvedValue(stored);
  }
  (coreStart.userStorage.set as jest.Mock).mockImplementation((_key: string, value: unknown) =>
    Promise.resolve(value)
  );

  render(
    coreStart.rendering.addContext(
      <KibanaContextProvider services={coreStart}>
        <NotificationSettings />
      </KibanaContextProvider>
    )
  );

  return coreStart;
};

describe('NotificationSettings', () => {
  it('stays hidden when the notification center UI is off', () => {
    renderSettings({ uiEnabled: false });
    expect(screen.queryByTestId('notificationSettings')).not.toBeInTheDocument();
  });

  it('stays hidden without the show privilege', () => {
    renderSettings({ canShow: false });
    expect(screen.queryByTestId('notificationSettings')).not.toBeInTheDocument();
  });

  it('stays hidden when user storage is unavailable', () => {
    renderSettings({ storageAvailable: false });
    expect(screen.queryByTestId('notificationSettings')).not.toBeInTheDocument();
  });

  it('shows an enabled switch for every registered namespace', async () => {
    renderSettings();

    for (const namespace of NOTIFICATION_NAMESPACES) {
      expect(await screen.findByTestId(`notificationSettingsToggle-${namespace}`)).toBeChecked();
    }
    expect(screen.getByRole('heading', { name: 'Notification settings' })).toBeInTheDocument();
  });

  it('turns a namespace off and stores the choice', async () => {
    const coreStart = renderSettings();
    const user = userEvent.setup();

    await user.click(await screen.findByTestId('notificationSettingsToggle-workflows'));

    await waitFor(() => {
      expect(coreStart.userStorage.set).toHaveBeenCalledWith(DISABLED_NAMESPACES_KEY, [
        'workflows',
      ]);
    });
    expect(screen.getByTestId('notificationSettingsToggle-workflows')).not.toBeChecked();
    expect(screen.getByTestId('notificationSettingsToggle-inference')).toBeChecked();
  });

  it('shows a stored namespace as off', async () => {
    renderSettings({ stored: ['alerts', 'unknown'] });

    expect(await screen.findByTestId('notificationSettingsToggle-alerts')).not.toBeChecked();
    expect(screen.getByTestId('notificationSettingsToggle-agents')).toBeChecked();
  });

  it('disables every namespace', async () => {
    const coreStart = renderSettings();
    const user = userEvent.setup();

    await user.click(await screen.findByTestId('notificationSettingsDisableAll'));

    await waitFor(() => {
      expect(coreStart.userStorage.set).toHaveBeenCalledWith(DISABLED_NAMESPACES_KEY, [
        ...NOTIFICATION_NAMESPACES,
      ]);
    });
    for (const namespace of NOTIFICATION_NAMESPACES) {
      expect(screen.getByTestId(`notificationSettingsToggle-${namespace}`)).not.toBeChecked();
    }
    expect(screen.getByTestId('notificationSettingsDisableAll')).toBeDisabled();
  });

  it('restores the previous switches when saving fails', async () => {
    const coreStart = renderSettings();
    (coreStart.userStorage.set as jest.Mock).mockRejectedValue(new Error('storage down'));
    const user = userEvent.setup();

    await user.click(await screen.findByTestId('notificationSettingsToggle-agents'));

    await waitFor(() => {
      expect(coreStart.notifications.toasts.addError).toHaveBeenCalled();
    });
    expect(screen.getByTestId('notificationSettingsToggle-agents')).toBeChecked();
  });

  it('shows an error when the saved settings cannot be loaded', async () => {
    const coreStart = renderSettings({ loadError: true });

    expect(await screen.findByTestId('notificationSettingsError')).toBeInTheDocument();
    expect(coreStart.notifications.toasts.addError).toHaveBeenCalled();
  });
});
