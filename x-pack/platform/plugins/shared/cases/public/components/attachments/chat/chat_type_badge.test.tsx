/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { ChatTypeBadge } from './chat_type_badge';

const getBadgeClassName = (element: React.ReactElement): string => {
  const { unmount } = render(element);
  const { className } = screen.getByTestId('reference-badge');
  unmount();
  return className;
};

describe('ChatTypeBadge', () => {
  it('renders Investigation with primary EuiBadge styling for investigation chats', () => {
    render(<ChatTypeBadge templateId="investigation" data-test-subj="chat-type-badge" />);

    const badge = screen.getByTestId('chat-type-badge');
    expect(badge).toHaveTextContent('Investigation');
    expect(badge.className).toBe(
      getBadgeClassName(
        <EuiBadge color="primary" data-test-subj="reference-badge">
          {'label'}
        </EuiBadge>
      )
    );
    expect(badge.className).not.toBe(
      getBadgeClassName(
        <EuiBadge color="accent" data-test-subj="reference-badge">
          {'label'}
        </EuiBadge>
      )
    );
  });

  it('renders Chat with hollow EuiBadge styling for non-investigation chats', () => {
    render(<ChatTypeBadge data-test-subj="chat-type-badge" />);

    const badge = screen.getByTestId('chat-type-badge');
    expect(badge).toHaveTextContent('Chat');
    expect(badge.className).toBe(
      getBadgeClassName(
        <EuiBadge color="hollow" data-test-subj="reference-badge">
          {'label'}
        </EuiBadge>
      )
    );
  });
});
