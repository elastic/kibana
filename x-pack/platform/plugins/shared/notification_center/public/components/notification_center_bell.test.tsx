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
import type { NotificationListItem } from '../../common';
import {
  GET_NOTIFICATIONS_PATH,
  GET_UNREAD_STATUS_PATH,
  MARK_ALL_READ_PATH,
  MARK_READ_PATH,
} from '../../common';
import { NotificationCenterBell } from './notification_center_bell';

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

const alreadyRead: NotificationListItem = {
  ...withoutLink,
  notification_id: 'inference:modelStatus:e5:eol',
  title: 'Already read',
  isRead: true,
};

const renderBell = ({ canUpdate = true }: { canUpdate?: boolean } = {}) => {
  const coreStart = coreMock.createStart();
  Object.assign(coreStart.application.capabilities, {
    notificationCenter: { show: true, update: canUpdate },
  });
  let hasUnread = true;
  (coreStart.http.get as jest.Mock).mockImplementation((path: string) => {
    if (path === GET_UNREAD_STATUS_PATH) {
      return Promise.resolve({ hasUnread });
    }
    if (path === GET_NOTIFICATIONS_PATH) {
      return Promise.resolve({ items: [withLink, withoutLink, alreadyRead], truncated: false });
    }
    return Promise.reject(new Error(`Unexpected path ${path}`));
  });
  (coreStart.http.post as jest.Mock).mockImplementation((path: string) => {
    if (path === MARK_ALL_READ_PATH) {
      hasUnread = false;
    }
    return Promise.resolve({ success: true });
  });

  renderWithI18n(
    <NotificationCenterBell
      http={coreStart.http}
      application={coreStart.application}
      toasts={coreStart.notifications.toasts}
    />
  );

  return coreStart;
};

const user = userEvent.setup({ pointerEventsCheck: 0 });

describe('NotificationCenterBell', () => {
  it('shows a dot when something is unread and lists every notification', async () => {
    renderBell();

    await waitFor(() => {
      expect(screen.getByTestId('notificationCenterBellButton')).toHaveAccessibleName(
        'Notifications, unread'
      );
    });
    expect(
      screen
        .getByTestId('notificationCenterBellButton')
        .querySelector('.euiHeaderSectionItemButton__notification--dot')
    ).not.toBeNull();

    await user.click(screen.getByTestId('notificationCenterBellButton'));

    expect(await screen.findByText('ELSER v2 is deprecated')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2 New notifications' })).toBeInTheDocument();
    expect(screen.getByText('Reranking is available in preview')).toBeInTheDocument();
    expect(screen.getByText('Already read')).toBeInTheDocument();
    expect(
      screen
        .getAllByTestId('notificationCenterListItem')
        .filter((item) => item.dataset.isRead === 'false')
    ).toHaveLength(2);
    expect(screen.getAllByText(/ago/i)).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Clear all' })).toBeInTheDocument();
    expect(screen.getByTestId('notificationCenterSettingsButton')).toBeInTheDocument();
    expect(screen.getAllByTestId('notificationCenterElasticAvatar')).toHaveLength(3);
    expect(screen.getAllByTestId('notificationCenterElasticAvatar')[0]).toHaveAccessibleName(
      'Elastic'
    );
    expect(screen.getAllByTestId('notificationCenterNamespaceIcon')).toHaveLength(3);
    expect(screen.queryByTestId('notificationCenterSenderAvatar')).not.toBeInTheDocument();
    expect(screen.getByTestId('notificationCenterMarkAllRead')).toBeInTheDocument();
  });

  it('follows the notification link and marks it read', async () => {
    const coreStart = renderBell();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByRole('link', { name: /ELSER v2 is deprecated/ }));

    await waitFor(() => {
      expect(coreStart.http.post).toHaveBeenCalledWith(MARK_READ_PATH, {
        version: '1',
        body: JSON.stringify({ notification_id: withLink.notification_id }),
      });
    });
    expect(coreStart.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/management/data/inference_endpoints'
    );
  });

  it('marks a notification without a link read and leaves the popover open', async () => {
    const coreStart = renderBell();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(
      await screen.findByRole('button', { name: /Reranking is available in preview/ })
    );

    await waitFor(() => {
      expect(coreStart.http.post).toHaveBeenCalledWith(MARK_READ_PATH, {
        version: '1',
        body: JSON.stringify({ notification_id: withoutLink.notification_id }),
      });
      expect(
        screen.getByRole('button', { name: /Reranking is available in preview/ })
      ).toHaveAttribute('data-is-read', 'true');
    });
    expect(coreStart.application.navigateToUrl).not.toHaveBeenCalled();
    expect(screen.getByText('ELSER v2 is deprecated')).toBeInTheDocument();
  });

  it('marks every notification read from the popover link', async () => {
    const coreStart = renderBell();
    await user.click(await screen.findByTestId('notificationCenterBellButton'));
    await user.click(await screen.findByTestId('notificationCenterMarkAllRead'));

    await waitFor(() => {
      expect(coreStart.http.post).toHaveBeenCalledWith(MARK_ALL_READ_PATH, { version: '1' });
      expect(screen.getByTestId('notificationCenterMarkAllRead')).toBeDisabled();
    });
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByText('ELSER v2 is deprecated')).toBeInTheDocument();
    expect(screen.getByText('Already read')).toBeInTheDocument();
    expect(
      screen
        .queryAllByTestId('notificationCenterListItem')
        .filter((item) => item.dataset.isRead === 'false')
    ).toHaveLength(0);
    await waitFor(() => {
      expect(screen.getByTestId('notificationCenterBellButton')).toHaveAccessibleName(
        'Notifications'
      );
    });
  });

  it('opens a notification without marking it read when the update privilege is absent', async () => {
    const coreStart = renderBell({ canUpdate: false });
    await user.click(await screen.findByTestId('notificationCenterBellButton'));

    expect(await screen.findByTestId('notificationCenterMarkAllRead')).toBeDisabled();
    await user.click(await screen.findByTestId('notificationCenterListItemActions'));
    expect(screen.queryByTestId('notificationCenterMarkRead')).not.toBeInTheDocument();

    await user.click(await screen.findByRole('link', { name: /ELSER v2 is deprecated/ }));

    expect(coreStart.http.post).not.toHaveBeenCalled();
    expect(coreStart.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/management/data/inference_endpoints'
    );
  });
});
