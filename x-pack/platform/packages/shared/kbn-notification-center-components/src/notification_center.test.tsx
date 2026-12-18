/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import type { NotificationViewItem } from './types';
import { NotificationCenter } from './notification_center';

const timestamp = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const warning: NotificationViewItem = {
  id: 'inference:modelStatus:elser:deprecated',
  title: 'ELSER v2 is deprecated',
  timestamp,
  severity: 'warning',
  isRead: false,
  namespaceLabel: 'Inference',
  namespaceIcon: 'machineLearningApp',
  senderLabel: 'Model lifecycle',
  ctaLabel: 'Manage inference endpoints',
  href: '/app/management/data/inference_endpoints',
};

const info: NotificationViewItem = {
  id: 'inference:modelStatus:rerank:preview',
  title: 'Reranking is available in preview',
  timestamp,
  severity: 'info',
  isRead: false,
  namespaceLabel: 'Inference',
  namespaceIcon: 'machineLearningApp',
};

const read: NotificationViewItem = {
  ...info,
  id: 'inference:modelStatus:e5:eol',
  title: 'Already read',
  severity: 'critical',
  isRead: true,
};

const renderCenter = (overrides: Partial<React.ComponentProps<typeof NotificationCenter>> = {}) => {
  const onOpenChange = jest.fn();
  const onMarkRead = jest.fn();
  const onMarkAllRead = jest.fn();
  const onOpen = jest.fn();
  const onOpenSettings = jest.fn();
  renderWithI18n(
    <NotificationCenter
      items={[warning, info, read]}
      isOpen={false}
      isLoading={false}
      hasError={false}
      isMarkingAll={false}
      canUpdate
      hasUnread
      unreadCount={2}
      onOpenChange={onOpenChange}
      onMarkRead={onMarkRead}
      onMarkAllRead={onMarkAllRead}
      onOpen={onOpen}
      settingsHref="/security/account"
      onOpenSettings={onOpenSettings}
      {...overrides}
    />
  );
  return { onOpenChange, onMarkRead, onMarkAllRead, onOpen, onOpenSettings };
};

const user = userEvent.setup({ pointerEventsCheck: 0 });

describe('NotificationCenter', () => {
  it('shows an unread dot and lists notifications with severity', async () => {
    const { onOpenChange } = renderCenter();
    const button = screen.getByTestId('notificationCenterBellButton');

    expect(button).toHaveAccessibleName('Notifications, 2 unread');
    expect(screen.getByTestId('notificationCenterBellDot')).toBeInTheDocument();
    expect(button.querySelector('.euiNotificationBadge')).toBeNull();
    expect(button).not.toHaveTextContent('2');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).toHaveAttribute('aria-expanded', 'false');

    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('2 new notifications');
    act(() => {
      button.focus();
    });
    await user.keyboard('{Enter}');
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('opens the list from the bell and marks a row read', async () => {
    const { onMarkRead, onOpen, onMarkAllRead, onOpenSettings } = renderCenter({ isOpen: true });

    const heading = screen.getByRole('heading', { name: '2 New notifications' });
    const dialog = screen.getByRole('dialog');
    expect(heading).toBeInTheDocument();
    expect(dialog).toHaveAccessibleName('2 New notifications');
    expect(screen.getByRole('list')).toHaveAttribute('aria-labelledby', heading.id);
    expect(screen.getByTestId('notificationCenterBellButton')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(
      screen.getByRole('button', { name: 'Actions for ELSER v2 is deprecated' })
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: /ELSER v2 is deprecated/ })).toHaveAccessibleName(
      /Unread\. Warning\. Model lifecycle ELSER v2 is deprecated/
    );
    const preview = screen.getByRole('button', {
      name: /Unread\. Info\. Reranking is available in preview/,
    });
    expect(preview).toHaveAccessibleName(/Clear\./);
    expect(screen.getByText(/Warning\./)).toBeInTheDocument();
    expect(screen.getByText(/Critical\./)).toBeInTheDocument();
    expect(screen.getAllByTestId('notificationCenterListItem')[0]).toHaveAttribute(
      'data-severity',
      'warning'
    );

    await user.click(screen.getByRole('link', { name: /ELSER v2 is deprecated/ }));
    expect(onOpen).toHaveBeenCalledWith(warning.id);

    await user.click(preview);
    expect(onMarkRead).toHaveBeenCalledWith(info.id);

    await user.click(screen.getByTestId('notificationCenterMarkAllRead'));
    expect(onMarkAllRead).toHaveBeenCalled();

    const settings = screen.getByRole('link', { name: 'User settings' });
    expect(settings).toHaveAttribute('href', '/security/account');
    await user.click(settings);
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('hides mark-read when the caller cannot update', async () => {
    const { onMarkRead, onOpen } = renderCenter({ isOpen: true, canUpdate: false });

    expect(screen.getByTestId('notificationCenterMarkAllRead')).toBeDisabled();
    await user.click(screen.getAllByTestId('notificationCenterListItemActions')[0]);
    expect(screen.queryByTestId('notificationCenterMarkRead')).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /ELSER v2 is deprecated/ }));
    expect(onOpen).toHaveBeenCalledWith(warning.id);
    expect(onMarkRead).not.toHaveBeenCalled();
  });

  it('shows a capped unread count in the bell tooltip', async () => {
    renderCenter({ unreadCount: 99, unreadCountCapped: true });
    const button = screen.getByTestId('notificationCenterBellButton');

    expect(button).toHaveAccessibleName('Notifications, 99 or more unread');
    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('99+ new notifications');
  });

  it('shows a dot without a count before the list has loaded', async () => {
    renderCenter({ unreadCount: undefined, items: [], isOpen: false });
    expect(screen.getByTestId('notificationCenterBellDot')).toBeInTheDocument();
    const button = screen.getByTestId('notificationCenterBellButton');
    expect(button.querySelector('.euiNotificationBadge')).toBeNull();
    expect(button).toHaveAccessibleName('Notifications, unread');

    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('New notifications');
  });

  it('announces an empty list and opens settings', async () => {
    const { onOpenSettings } = renderCenter({
      items: [],
      isOpen: true,
      hasUnread: false,
      unreadCount: 0,
    });
    const empty = screen.getByTestId('notificationCenterEmptyState');
    expect(empty).toHaveTextContent('There are no notifications');
    expect(empty).toHaveTextContent(
      'Keep up to date with all the important actions you, your teams and agents take. You can configure what you can get notified on.'
    );
    const settings = screen.getByRole('link', { name: 'Go to Notification settings' });
    expect(settings).toHaveAttribute('href', '/security/account');
    await user.click(settings);
    expect(onOpenSettings).toHaveBeenCalled();
    const button = screen.getByTestId('notificationCenterBellButton');
    expect(button).toHaveAccessibleName('Notifications');
    expect(screen.queryByTestId('notificationCenterBellDot')).not.toBeInTheDocument();
  });

  it('announces that notifications are loading', () => {
    renderCenter({ items: [], isOpen: true, isLoading: true, hasUnread: false, unreadCount: 0 });
    expect(screen.getByRole('status')).toHaveTextContent('Loading notifications');
    expect(screen.getByTestId('notificationCenterLoading')).toHaveAttribute('aria-hidden', 'true');
  });

  it('announces a load error', () => {
    renderCenter({ items: [], isOpen: true, hasError: true, hasUnread: false, unreadCount: 0 });
    expect(screen.getByRole('alert')).toHaveTextContent('Notifications could not be loaded.');
  });
});
