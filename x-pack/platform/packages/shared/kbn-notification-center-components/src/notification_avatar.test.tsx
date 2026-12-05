/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { NotificationAvatar } from './notification_avatar';

describe('NotificationAvatar', () => {
  it('shows the Elastic logo with the ML icon overlapping for inference', () => {
    const { container } = renderWithI18n(
      <NotificationAvatar
        namespaceLabel="Inference"
        namespaceIcon="machineLearningApp"
        senderLabel="Model lifecycle"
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
        namespaceLabel="Agents"
        namespaceIcon="productAgent"
        senderLabel="Agent builder"
      />
    );

    expect(screen.getByTestId('notificationCenterSenderAvatar')).toHaveAccessibleName(
      'Agent builder'
    );
    expect(screen.getByTestId('notificationCenterNamespaceIcon')).toHaveAccessibleName('Agents');
  });

  it('uses the namespace icon when there is no sender', () => {
    renderWithI18n(<NotificationAvatar namespaceLabel="Alerts" namespaceIcon="bell" />);

    expect(screen.getByTestId('notificationCenterNamespaceAvatar')).toHaveAccessibleName('Alerts');
    expect(screen.queryByTestId('notificationCenterSenderAvatar')).not.toBeInTheDocument();
  });

  it('renders the sender profile image when one is present', () => {
    const { container } = renderWithI18n(
      <NotificationAvatar
        namespaceLabel="Cases"
        namespaceIcon="bell"
        senderLabel="Test User"
        senderAvatar={{ imageUrl: 'data:image/png;base64,AAAA', initials: 'TU' }}
      />
    );

    expect(container.querySelector('[data-test-subj="notificationCenterSenderAvatar"]')).toHaveStyle(
      'background-image: url(data:image/png;base64,AAAA)'
    );
  });

  it('falls back to initials when the sender has no image', () => {
    renderWithI18n(
      <NotificationAvatar
        namespaceLabel="Cases"
        namespaceIcon="bell"
        senderLabel="Test User"
        senderAvatar={{ initials: 'TU', color: '#EE72A6' }}
      />
    );

    expect(screen.getByTestId('notificationCenterSenderAvatar')).toHaveTextContent('TU');
  });
});
