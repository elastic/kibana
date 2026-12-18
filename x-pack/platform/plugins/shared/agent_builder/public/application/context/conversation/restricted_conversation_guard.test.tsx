/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { useConversation } from '../../hooks/use_conversation';
import { useEffectiveSpaceDefaultAgent } from '../../hooks/use_space_default_agent';
import { useConversationContext } from './conversation_context';
import { RestrictedConversationGuard } from './restricted_conversation_guard';

jest.mock('../../hooks/use_conversation', () => ({ useConversation: jest.fn() }));
jest.mock('../../hooks/use_space_default_agent', () => ({
  useEffectiveSpaceDefaultAgent: jest.fn(),
}));
jest.mock('./conversation_context', () => ({ useConversationContext: jest.fn() }));
jest.mock('../../components/redirects/redirect_loading', () => ({
  RedirectLoading: () => <div>loading-spinner</div>,
}));

const mockUseConversation = jest.mocked(useConversation);
const mockUseEffectiveSpaceDefaultAgent = jest.mocked(useEffectiveSpaceDefaultAgent);
const mockUseConversationContext = jest.mocked(useConversationContext);

const setConversationId = jest.fn();

const mockState = ({
  isRestricted,
  conversationId,
  conversationAgentId,
  isFetching = false,
}: {
  isRestricted: boolean;
  conversationId?: string;
  conversationAgentId?: string;
  isFetching?: boolean;
}) => {
  mockUseEffectiveSpaceDefaultAgent.mockReturnValue({
    effectiveDefaultAgentId: 'team-agent',
    isRestricted,
    isReady: true,
  });
  mockUseConversationContext.mockReturnValue({
    conversationId,
    setConversationId,
  } as unknown as ReturnType<typeof useConversationContext>);
  mockUseConversation.mockReturnValue({
    conversation: conversationAgentId ? { agent_id: conversationAgentId } : undefined,
    isFetching,
    isError: false,
  } as unknown as ReturnType<typeof useConversation>);
};

const guardedChat = (
  <RestrictedConversationGuard>
    <div>chat</div>
  </RestrictedConversationGuard>
);

const setup = (state: Parameters<typeof mockState>[0]) => {
  mockState(state);
  return render(guardedChat);
};

describe('RestrictedConversationGuard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('starts a new chat when a restricted user restores a conversation of another agent', () => {
    setup({ isRestricted: true, conversationId: 'old', conversationAgentId: 'elastic-ai-agent' });

    expect(setConversationId).toHaveBeenCalledWith(undefined);
    expect(screen.getByText('loading-spinner')).toBeInTheDocument();
    expect(screen.queryByText('chat')).not.toBeInTheDocument();
  });

  it('keeps a restored conversation of the space default agent', () => {
    setup({ isRestricted: true, conversationId: 'old', conversationAgentId: 'team-agent' });

    expect(screen.getByText('chat')).toBeInTheDocument();
    expect(setConversationId).not.toHaveBeenCalled();
  });

  it('keeps the chat while a new conversation streams (its query is paused)', () => {
    setup({ isRestricted: true, conversationId: 'new' });

    expect(screen.getByText('chat')).toBeInTheDocument();
  });

  it('keeps the chat while a restricted user opens another chat from the history', () => {
    const { rerender } = setup({
      isRestricted: true,
      conversationId: 'old',
      conversationAgentId: 'team-agent',
    });

    mockState({ isRestricted: true, conversationId: 'other', isFetching: true });
    rerender(guardedChat);

    expect(screen.getByText('chat')).toBeInTheDocument();
  });

  it('keeps the chat when a restricted user comes back to the restored chat later', () => {
    const { rerender } = setup({
      isRestricted: true,
      conversationId: 'old',
      conversationAgentId: 'team-agent',
    });
    mockState({ isRestricted: true, conversationId: 'other', conversationAgentId: 'team-agent' });
    rerender(guardedChat);

    mockState({ isRestricted: true, conversationId: 'old', isFetching: true });
    rerender(guardedChat);

    expect(screen.getByText('chat')).toBeInTheDocument();
  });

  it('lets admins keep a conversation of any agent', () => {
    setup({ isRestricted: false, conversationId: 'old', conversationAgentId: 'elastic-ai-agent' });

    expect(screen.getByText('chat')).toBeInTheDocument();
    expect(setConversationId).not.toHaveBeenCalled();
  });
});
