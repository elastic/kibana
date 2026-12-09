/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { ChatAgents } from '../../hooks/use_chat_agents';
import { ChatAgentsField } from './chat_agents_field';
import { createChatAgents } from './chat_agents_test_utils';

const renderField = (chatAgents: ChatAgents, { showSaveButton = true } = {}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <ChatAgentsField
          chatAgents={chatAgents}
          showSaveButton={showSaveButton}
          ebtElement="test.element"
        />
      </EuiProvider>
    </I18nProvider>
  );

const getComboInput = () => screen.getByRole('combobox');

describe('ChatAgentsField', () => {
  it('shows the chosen agents as chips', () => {
    renderField(createChatAgents({ selectedIds: ['support'] }));

    expect(screen.getByTestId('contextChatAgentsComboBox')).toHaveTextContent('Support agent');
    expect(screen.getByTestId('contextChatAgentsComboBox')).not.toHaveTextContent(
      'Elastic AI Agent'
    );
  });

  it('keeps the chips in list order, whatever order they were picked in', () => {
    renderField(createChatAgents({ selectedIds: ['support', 'elastic-ai-agent'] }));

    expect(screen.getByTestId('contextChatAgentsComboBox')).toHaveTextContent(
      /Elastic AI Agent.*Support agent/
    );
  });

  it('opens the agent list on click and picks an agent', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const chatAgents = createChatAgents({ selectedIds: ['support'] });
    renderField(chatAgents);

    await user.click(getComboInput());
    await user.click(await screen.findByTestId('contextChatAgentOption-elastic-ai-agent'));

    expect(chatAgents.setSelectedIds).toHaveBeenCalledWith(['support', 'elastic-ai-agent']);
  });

  it('turns Save on only when the agents changed, and saves on click', async () => {
    const user = userEvent.setup();
    const { rerender } = renderField(createChatAgents());
    expect(screen.getByTestId('contextChatAgentsSave')).toBeDisabled();

    const chatAgents = createChatAgents({ hasChanges: true });
    rerender(
      <I18nProvider>
        <EuiProvider>
          <ChatAgentsField chatAgents={chatAgents} showSaveButton ebtElement="test.element" />
        </EuiProvider>
      </I18nProvider>
    );
    await user.click(screen.getByTestId('contextChatAgentsSave'));

    expect(chatAgents.save).toHaveBeenCalled();
  });

  it('has no Save button in the setup wizard', () => {
    renderField(createChatAgents({ hasChanges: true }), { showSaveButton: false });

    expect(screen.queryByTestId('contextChatAgentsSave')).not.toBeInTheDocument();
  });

  it('names the agents the user cannot edit', () => {
    renderField(createChatAgents({ lockedAgentNames: ['Sales agent', 'Ops agent'] }));

    expect(
      screen.getByText("Also used by agents you can't edit: Sales agent, Ops agent")
    ).toBeInTheDocument();
  });

  it.each([
    ['memoryOff' as const, 'Memory is off'],
    ['experimentalFeaturesOff' as const, 'Agent Builder experimental features are off'],
  ])('warns and turns the field off with %s', (disabledReason, title) => {
    renderField(createChatAgents({ disabledReason, hasChanges: true }));

    expect(screen.getByTestId('contextChatAgentsDisabledCallout')).toHaveTextContent(title);
    expect(getComboInput()).toBeDisabled();
    expect(screen.getByTestId('contextChatAgentsSave')).toBeDisabled();
  });

  it('says so when the user can edit no agent, and still names the agents with this index', () => {
    renderField(createChatAgents({ options: [], lockedAgentNames: ['Sales agent'] }));

    expect(screen.getByText('You have no agents you can edit.')).toBeInTheDocument();
    expect(screen.getByText("Also used by agents you can't edit: Sales agent")).toBeInTheDocument();
    expect(getComboInput()).toBeDisabled();
  });
});
