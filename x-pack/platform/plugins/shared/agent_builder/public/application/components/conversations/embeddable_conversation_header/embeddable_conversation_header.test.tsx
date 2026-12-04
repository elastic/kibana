/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { useResolvedAgent } from '../../../hooks/agents/use_resolved_agent';
import { useAgentId, useHasActiveConversation } from '../../../hooks/use_conversation';
import { useConversationTemplateDisplay } from '../../../hooks/use_conversation_template_display';
import { useThreadParent, type ThreadParent } from '../../../hooks/threads/use_thread_parent';
import { EmbeddableConversationHeader } from './embeddable_conversation_header';

jest.mock('./embeddable_menu_button', () => ({
  EmbeddableMenuButton: () => <div data-test-subj="mockMenuButton" />,
}));

jest.mock('./embeddable_conversation_title', () => ({
  EmbeddableConversationTitle: () => <div data-test-subj="mockTitle" />,
}));

jest.mock('./embeddable_conversation_actions', () => ({
  EmbeddableConversationRightActions: () => <div data-test-subj="mockRightActions" />,
}));

jest.mock('../../../hooks/agents/use_resolved_agent', () => ({
  useResolvedAgent: jest.fn(),
}));

jest.mock('../../../hooks/use_conversation', () => ({
  useAgentId: jest.fn(),
  useHasActiveConversation: jest.fn(),
}));

jest.mock('../../../hooks/use_conversation_template_display', () => ({
  useConversationTemplateDisplay: jest.fn(),
}));

jest.mock('../../../hooks/threads/use_thread_parent', () => ({
  useThreadParent: jest.fn(),
}));

const renderHeader = (threadParent?: ThreadParent) => {
  jest.mocked(useAgentId).mockReturnValue('agent-1');
  jest
    .mocked(useResolvedAgent)
    .mockReturnValue({ agent: { name: 'Elastic AI Agent' } } as ReturnType<
      typeof useResolvedAgent
    >);
  jest.mocked(useHasActiveConversation).mockReturnValue(true);
  jest.mocked(useConversationTemplateDisplay).mockReturnValue(undefined);
  jest.mocked(useThreadParent).mockReturnValue(threadParent);

  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <EmbeddableConversationHeader />
      </IntlProvider>
    </EuiProvider>
  );
};

describe('EmbeddableConversationHeader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('links back to the parent beside the navigation menu on a thread', () => {
    const onClick = jest.fn();
    const threadParent: ThreadParent = {
      id: 'parent-1',
      title: 'Polishing ESQL Query',
      href: '/app/agent_builder/agents/agent-1/conversations/parent-1',
      onClick,
    };
    renderHeader(threadParent);

    const backButton = screen.getByTestId('agentBuilderThreadParentBackButton');
    expect(backButton).toHaveAccessibleName('Back to Polishing ESQL Query');
    expect(backButton).toHaveAttribute('href', threadParent.href);
    fireEvent.click(backButton);
    expect(onClick).toHaveBeenCalled();
  });

  it('shows no back button on a conversation that is not a thread', () => {
    renderHeader();

    expect(screen.queryByTestId('agentBuilderThreadParentBackButton')).not.toBeInTheDocument();
  });
});
