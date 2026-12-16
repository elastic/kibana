/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { coreMock } from '@kbn/core/public/mocks';
import type { NotificationListItem } from '@kbn/notification-center-plugin/common';
import {
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  OVERRIDES_KEY,
  READ_ALL_BEFORE_KEY,
} from '@kbn/notification-center-plugin/common';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { NotificationCenterChrome } from './notification_center_chrome';

const timestamp = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const withLink: NotificationListItem = {
  '@timestamp': timestamp,
  notification_id: 'inference:modelStatus:elser:deprecated',
  namespace: 'inference',
  type: 'modelStatus',
  title: 'ELSER v2 is deprecated',
  severity: 'warning',
  isRead: false,
  sender: { id: 'inference.lifecycle', name: 'Model lifecycle' },
  cta: {
    link: '/app/management/data/inference_endpoints',
    linkText: 'Manage inference endpoints',
    locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' },
  },
};

const withoutLink: NotificationListItem = {
  '@timestamp': timestamp,
  notification_id: 'inference:modelStatus:rerank:preview',
  namespace: 'inference',
  type: 'modelStatus',
  title: 'Reranking is available in preview',
  severity: 'info',
  isRead: false,
};

const renderChrome = ({
  canUpdate = true,
  readOnlyRole = false,
  items = [withLink, withoutLink],
}: { canUpdate?: boolean; readOnlyRole?: boolean; items?: NotificationListItem[] } = {}) => {
  const coreStart = coreMock.createStart();
  Object.assign(coreStart.application.capabilities, {
    notificationCenter: { show: true, update: canUpdate && !readOnlyRole },
  });
  let hasUnread = true;
  (coreStart.http.get as jest.Mock).mockImplementation((path: string) => {
    if (path === GET_UNREAD_STATUS_PATH) {
      return Promise.resolve({
        hasUnread,
        unreadCount: hasUnread ? items.filter((item) => item.isRead === false).length : 0,
        capped: false,
      });
    }
    if (path === GET_NOTIFICATIONS_PATH) {
      return Promise.resolve({ items, truncated: false });
    }
    return Promise.reject(new Error(`Unexpected path ${path}`));
  });
  const store = new Map<string, unknown>();
  (coreStart.userStorage.get as jest.Mock).mockImplementation(
    async (key: string, fallback: unknown) => (store.has(key) ? store.get(key) : fallback)
  );
  (coreStart.userStorage.set as jest.Mock).mockImplementation(
    async (key: string, value: unknown) => {
      if (key === READ_ALL_BEFORE_KEY) {
        hasUnread = false;
      }
      store.set(key, value);
      return value;
    }
  );
  (coreStart.userStorage.isAvailable as jest.Mock).mockReturnValue(canUpdate);

  const navigate = jest.fn().mockResolvedValue(undefined);
  const getUrl = jest.fn().mockResolvedValue('/app/management/model_settings');
  const locators = {
    get: jest.fn((id: string) =>
      id === 'SEARCH_INFERENCE_ENDPOINTS' ? { id, navigate, getUrl } : undefined
    ),
  } as unknown as SharePluginStart['url']['locators'];

  renderWithI18n(
    <NotificationCenterChrome
      http={coreStart.http}
      application={coreStart.application}
      toasts={coreStart.notifications.toasts}
      userStorage={coreStart.userStorage}
      locators={locators}
    />
  );

  return { coreStart, navigate, locators };
};

const user = userEvent.setup({ pointerEventsCheck: 0 });

describe('NotificationCenterChrome', () => {
  it('shows the unread count in the bell tooltip before the list opens', async () => {
    renderChrome();
    const button = await screen.findByTestId('notificationCenterBellButton');
    await waitFor(() => {
      expect(button).toHaveAccessibleName('Notifications, 2 unread');
    });

    await user.hover(button);

    expect(await screen.findByRole('tooltip')).toHaveTextContent('2 new notifications');
  });

  it('follows the locator and writes the read override to user storage', async () => {
    const { coreStart, navigate } = renderChrome();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /ELSER v2 is deprecated/ }));

    await waitFor(() => {
      expect(coreStart.userStorage.set).toHaveBeenCalledWith(
        OVERRIDES_KEY,
        expect.objectContaining({
          [withLink.notification_id]: expect.objectContaining({ read: true }),
        })
      );
    });
    expect(coreStart.http.post).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({});
    expect(coreStart.application.navigateToUrl).not.toHaveBeenCalled();
  });

  it('marks every notification read from the popover', async () => {
    const { coreStart } = renderChrome();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByTestId('notificationCenterMarkAllRead'));

    await waitFor(() => {
      expect(coreStart.userStorage.set).toHaveBeenCalledWith(
        READ_ALL_BEFORE_KEY,
        expect.any(String)
      );
      expect(coreStart.userStorage.set).toHaveBeenCalledWith(OVERRIDES_KEY, {});
    });
    expect(coreStart.http.post).not.toHaveBeenCalled();
  });

  it('opens each notification at its own model link', async () => {
    const gemini: NotificationListItem = {
      '@timestamp': timestamp,
      notification_id: 'inference:modelStatus:gemini-3.5-flash:deprecated',
      namespace: 'inference',
      type: 'modelStatus',
      title: 'Google Gemini 3.5 Flash is no longer going to be supported after December 25, 2026.',
      severity: 'warning',
      isRead: false,
      cta: {
        link: '/app/management/modelManagement/elastic_inference_service?q=gemini',
        linkText: 'View model',
      },
    };
    const gpt: NotificationListItem = {
      '@timestamp': timestamp,
      notification_id: 'inference:modelStatus:gpt-7.1:ga',
      namespace: 'inference',
      type: 'modelStatus',
      title: 'OpenAI GPT-7.1 is now available',
      severity: 'info',
      isRead: false,
      cta: {
        link: '/app/management/modelManagement/elastic_inference_service?q=gpt',
        linkText: 'View model',
      },
    };
    const { coreStart } = renderChrome({ items: [gemini, gpt] });

    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /Google Gemini 3.5 Flash/ }));
    await waitFor(() => {
      expect(coreStart.application.navigateToUrl).toHaveBeenCalledWith(gemini.cta?.link);
    });

    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /OpenAI GPT-7.1/ }));
    await waitFor(() => {
      expect(coreStart.application.navigateToUrl).toHaveBeenCalledWith(gpt.cta?.link);
    });
  });

  it('opens user settings from the gear next to clear all', async () => {
    const { coreStart } = renderChrome();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    const settings = await screen.findByRole('link', { name: 'User settings' });
    expect(settings).toHaveAttribute('href', expect.stringMatching(/\/security\/account$/));
    await user.click(settings);
    expect(coreStart.application.navigateToUrl).toHaveBeenCalledWith(
      expect.stringMatching(/\/security\/account$/)
    );
  });

  it('opens a notification without writing read state when user storage is unavailable', async () => {
    const { coreStart, navigate } = renderChrome({ canUpdate: false });
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /ELSER v2 is deprecated/ }));

    expect(navigate).toHaveBeenCalled();
    expect(coreStart.userStorage.set).not.toHaveBeenCalled();
  });

  it('lets a read-only role clear its own notification', async () => {
    const { coreStart } = renderChrome({ readOnlyRole: true });
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /ELSER v2 is deprecated/ }));

    expect(coreStart.userStorage.set).toHaveBeenCalled();
  });
});
