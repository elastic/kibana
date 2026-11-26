/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { useConversationContext } from '../context/conversation/conversation_context';
import type { ConversationActions } from '../context/conversation/use_conversation_actions';
import { useConversationStream } from './use_conversation_stream';

const mockMutateSendMessage = jest.fn();

jest.mock('../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conv-1',
}));
jest.mock('./use_conversation', () => ({
  useAgentId: () => 'agent-1',
  useConversation: () => ({ conversation: undefined }),
}));
jest.mock('./chat/use_connector_selection', () => ({
  useConnectorSelection: () => ({ selectedConnector: undefined }),
}));
jest.mock('./agents/use_agent_model', () => ({ useAgentModel: () => ({ isLocked: false }) }));
jest.mock('../context/streaming/streaming_context', () => ({
  useStreamingContext: () => ({
    activeStreams: new Map(),
    mutateSendMessage: mockMutateSendMessage,
    mutateResumeRound: jest.fn(),
    cancelStream: jest.fn(),
  }),
  useStreamRecord: () => ({}),
}));

const stagedAttachment: ConversationAttachment = { id: 'attachment-1', type: 'note' };
const resetAttachments = jest.fn();

const conversationActions: ConversationActions = {
  invalidateConversation: jest.fn(),
  onExecutionStarted: jest.fn(),
  onExecutionTerminated: jest.fn(),
  refetchConversation: jest.fn(),
  deleteConversation: jest.fn(),
  renameConversation: jest.fn(),
};

describe('useConversationStream', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useConversationContext).mockReturnValue({
      isEmbeddedContext: false,
      conversationActions,
      attachments: [stagedAttachment],
      resetAttachments,
    });
  });

  it('sends the composer attachments with the message by default', () => {
    const { result } = renderHook(() => useConversationStream());

    result.current.sendMessage({ message: 'hello', conversationId: 'conv-2' });

    expect(mockMutateSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'hello',
        conversationId: 'conv-2',
        attachments: [stagedAttachment],
        resetAttachments,
      })
    );
  });

  it('leaves the composer attachments untouched when told not to include them', () => {
    const { result } = renderHook(() => useConversationStream());

    result.current.sendMessage({
      message: 'hello',
      conversationId: 'conv-2',
      includeComposerAttachments: false,
    });

    const [vars] = mockMutateSendMessage.mock.calls[0];
    expect(vars).toMatchObject({ message: 'hello', conversationId: 'conv-2', agentId: 'agent-1' });
    expect(vars).not.toHaveProperty('attachments');
    expect(vars).not.toHaveProperty('resetAttachments');
  });
});
