/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { AgentsPopoverView } from './agents_popover_view';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useAgentBuilderAgents } from '../../../hooks/agents/use_agents';
import { useAgentId } from '../../../hooks/use_conversation';
import { useAgentOptions } from '../../common/agent_selector/use_agent_options';

jest.mock('../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../../../hooks/agents/use_agents', () => ({ useAgentBuilderAgents: jest.fn() }));
jest.mock('../../../hooks/use_conversation', () => ({ useAgentId: jest.fn() }));
jest.mock('../../../hooks/use_navigation', () => ({
  useNavigation: () => ({ createAgentBuilderUrl: (path: string) => path }),
}));
jest.mock('../../common/agent_selector/use_agent_options', () => ({ useAgentOptions: jest.fn() }));
jest.mock('../conversation_input/input_actions/input_actions.styles', () => ({
  useSelectorListStyles: () => '',
}));
jest.mock('@kbn/ebt-click', () => ({ getEbtProps: jest.fn(() => ({})) }));

const mockUseConversationContext = jest.mocked(useConversationContext);
const mockUseAgentBuilderAgents = jest.mocked(useAgentBuilderAgents);
const mockUseAgentId = jest.mocked(useAgentId);
const mockUseAgentOptions = jest.mocked(useAgentOptions);

describe('AgentsPopoverView', () => {
  const setAgentId = jest.fn();
  const onClose = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationContext.mockReturnValue({
      agentId: 'agent-for-new-chat',
      setAgentId,
    } as unknown as ReturnType<typeof useConversationContext>);
    mockUseAgentBuilderAgents.mockReturnValue({
      agents: [],
    } as unknown as ReturnType<typeof useAgentBuilderAgents>);
    mockUseAgentId.mockReturnValue('agent-of-open-chat');
    mockUseAgentOptions.mockReturnValue({
      agentOptions: [{ key: 'agent-of-open-chat', label: 'Open chat agent', checked: 'on' }],
      renderAgentOption: () => <span>Open chat agent</span>,
    });

    render(
      <IntlProvider locale="en">
        <AgentsPopoverView
          panelHeight={400}
          panelWidth={300}
          onBack={jest.fn()}
          onClose={onClose}
        />
      </IntlProvider>
    );
  });

  it('checks the agent of the open chat, not the agent for a new chat', () => {
    expect(mockUseAgentOptions).toHaveBeenCalledWith(
      expect.objectContaining({ selectedAgentId: 'agent-of-open-chat' })
    );
  });

  it('starts a new chat when the checked agent is clicked', () => {
    fireEvent.click(screen.getByText('Open chat agent'));

    expect(setAgentId).toHaveBeenCalledWith('agent-of-open-chat');
    expect(onClose).toHaveBeenCalled();
  });
});
