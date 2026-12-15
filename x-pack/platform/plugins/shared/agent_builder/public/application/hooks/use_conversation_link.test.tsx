/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useConversationContext } from '../context/conversation/conversation_context';
import { useConversationLink } from './use_conversation_link';
import { useNavigation } from './use_navigation';

jest.mock('../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('./use_navigation', () => ({ useNavigation: jest.fn() }));

const setConversationId: (conversationId?: string) => void = jest.fn();

const setState = ({
  isEmbeddedContext = false,
  canSwitchInPlace = true,
}: {
  isEmbeddedContext?: boolean;
  canSwitchInPlace?: boolean;
} = {}) => {
  jest.mocked(useConversationContext).mockReturnValue({
    isEmbeddedContext,
    setConversationId: canSwitchInPlace ? setConversationId : undefined,
  } as ReturnType<typeof useConversationContext>);
  jest.mocked(useNavigation).mockReturnValue({
    createAgentBuilderUrl: (path: string) => `/app/agent_builder${path}`,
  } as ReturnType<typeof useNavigation>);
};

const ConversationLink = () => {
  const link = useConversationLink({ agentId: 'agent-1', conversationId: 'thread-1' });
  return (
    <a href={link?.href} onClick={link?.onClick} data-test-subj="conversationLink">
      Thread
    </a>
  );
};

describe('useConversationLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('links to the conversation in the app, leaving the click to Kibana', () => {
    setState();
    const { result } = renderHook(() =>
      useConversationLink({ agentId: 'agent-1', conversationId: 'thread-1' })
    );

    expect(result.current).toEqual({
      href: '/app/agent_builder/agents/agent-1/conversations/thread-1',
    });
  });

  it.each([
    ['the agent', { conversationId: 'thread-1' }],
    ['the conversation', { agentId: 'agent-1' }],
  ])('returns nothing until %s is known', (_, target) => {
    setState();

    expect(renderHook(() => useConversationLink(target)).result.current).toBeUndefined();
  });

  it('opens the conversation in place when embedded', () => {
    setState({ isEmbeddedContext: true });
    render(<ConversationLink />);

    const isDefaultAllowed = fireEvent.click(screen.getByTestId('conversationLink'));

    expect(isDefaultAllowed).toBe(false);
    expect(setConversationId).toHaveBeenCalledWith('thread-1');
  });

  it('leaves a modified click to the browser when embedded', () => {
    setState({ isEmbeddedContext: true });
    render(<ConversationLink />);

    const isDefaultAllowed = fireEvent.click(screen.getByTestId('conversationLink'), {
      ctrlKey: true,
    });

    expect(isDefaultAllowed).toBe(true);
    expect(setConversationId).not.toHaveBeenCalled();
  });

  it('falls back to href navigation when embedded without setConversationId', () => {
    setState({ isEmbeddedContext: true, canSwitchInPlace: false });
    const { result } = renderHook(() =>
      useConversationLink({ agentId: 'agent-1', conversationId: 'thread-1' })
    );

    expect(result.current).toEqual({
      href: '/app/agent_builder/agents/agent-1/conversations/thread-1',
    });
  });
});
