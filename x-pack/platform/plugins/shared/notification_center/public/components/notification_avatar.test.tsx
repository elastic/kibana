/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import type { NotificationListItem } from '../../common';
import { NotificationAvatar } from './notification_avatar';

const notification = (overrides: Partial<NotificationListItem> = {}): NotificationListItem => ({
  '@timestamp': '2026-11-20T12:00:00.000Z',
  notification_id: 'inference:modelStatus:elser:deprecated',
  namespace: 'inference',
  type: 'modelStatus',
  title: 'ELSER v2 is deprecated',
  severity: 'warning',
  isRead: false,
  ...overrides,
});

describe('NotificationAvatar', () => {
  it('shows the Elastic logo with the ML icon overlapping for inference', () => {
    const { container } = renderWithI18n(
      <NotificationAvatar
        notification={notification({
          sender: { id: 'inference.lifecycle', name: 'Model lifecycle' },
        })}
      />
    );

    expect(screen.getByTestId('notificationCenterElasticAvatar')).toHaveAccessibleName('Elastic');
    expect(container.querySelector('[data-euiicon-type="logoElastic"]')).toBeInTheDocument();
    expect(screen.getByTestId('notificationCenterNamespaceIcon')).toHaveAccessibleName('Inference');
    expect(container.querySelector('[data-euiicon-type="machineLearningApp"]')).toBeInTheDocument();
    expect(screen.queryByTestId('notificationCenterSenderAvatar')).not.toBeInTheDocument();
  });

  it('shows the sender and the namespace icon when a sender is present', () => {
    renderWithI18n(
      <NotificationAvatar
        notification={notification({
          namespace: 'agents',
          type: 'status',
          sender: { id: 'agent.builder', name: 'Agent builder' },
        })}
      />
    );

    expect(screen.getByTestId('notificationCenterSenderAvatar')).toHaveAccessibleName(
      'Agent builder'
    );
    expect(screen.getByTestId('notificationCenterNamespaceIcon')).toHaveAccessibleName('Agents');
  });

  it('falls back to the sender id when the sender has no name', () => {
    renderWithI18n(
      <NotificationAvatar
        notification={notification({
          namespace: 'agents',
          type: 'status',
          sender: { id: 'agent.builder' },
        })}
      />
    );

    expect(screen.getByTestId('notificationCenterSenderAvatar')).toHaveAccessibleName(
      'agent.builder'
    );
  });

  it('uses the namespace icon when there is no sender', () => {
    renderWithI18n(
      <NotificationAvatar
        notification={notification({ namespace: 'alerts', type: 'status', sender: undefined })}
      />
    );

    expect(screen.getByTestId('notificationCenterNamespaceAvatar')).toHaveAccessibleName('Alerts');
    expect(screen.queryByTestId('notificationCenterSenderAvatar')).not.toBeInTheDocument();
  });

  it('uses the namespace string for an application the registry does not list', () => {
    renderWithI18n(
      <NotificationAvatar
        notification={notification({ namespace: 'cloud', type: 'maintenance' })}
      />
    );

    expect(screen.getByTestId('notificationCenterNamespaceAvatar')).toHaveAccessibleName('cloud');
  });
});
