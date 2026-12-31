/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TestProviders, kibanaMock } from '../../../common/mock';
import type { StartServices } from '../../../types';
import { useAgentBuilderAvailability } from '../../../agent_builder/hooks/use_agent_builder_availability';
import { SettingsOrChatButton } from './settings_or_chat_button';

jest.mock('../../../agent_builder/hooks/use_agent_builder_availability');

const openChat = jest.fn();

const setup = ({
  isAgentBuilderEnabled = true,
  hasValidAgentBuilderLicense = true,
}: {
  isAgentBuilderEnabled?: boolean;
  hasValidAgentBuilderLicense?: boolean;
} = {}) => {
  (useAgentBuilderAvailability as jest.Mock).mockReturnValue({
    isAgentBuilderEnabled,
    hasValidAgentBuilderLicense,
  });
  return render(
    <SettingsOrChatButton
      label="Assign"
      settingsItem={{
        label: 'Assign in settings',
        linkProps: { href: '/settings', onClick: jest.fn() },
      }}
      chatItem={{ label: 'Assign with AI', prompt: 'Set a criticality' }}
    />,
    {
      wrapper: ({ children }) => (
        <TestProviders
          startServices={{ ...kibanaMock, agentBuilder: { openChat } } as unknown as StartServices}
        >
          {children}
        </TestProviders>
      ),
    }
  );
};

describe('SettingsOrChatButton', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers the settings page and the chat in a menu, and sends the prompt at once from the chat item', () => {
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    expect(screen.getByRole('menuitem', { name: 'Assign in settings' })).toHaveAttribute(
      'href',
      '/settings'
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Assign with AI' }));

    expect(openChat).toHaveBeenCalledWith({
      newConversation: true,
      initialMessage: 'Set a criticality',
      autoSendInitialMessage: true,
      sessionTag: 'security',
    });
  });

  it.each([
    ['Agent Builder is not enabled', { isAgentBuilderEnabled: false }],
    ['the license does not include it', { hasValidAgentBuilderLicense: false }],
  ])('is a plain link to the settings page when %s', (_, options) => {
    setup(options);

    expect(screen.getByRole('link', { name: 'Assign' })).toHaveAttribute('href', '/settings');
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
  });
});
