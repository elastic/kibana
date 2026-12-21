/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement, type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type {
  ConversationAttachment,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import { useConversationContext } from '../context/conversation/conversation_context';
import type { ConversationActions } from '../context/conversation/use_conversation_actions';
import { queryKeys } from '../query_keys';
import { useConversationStream } from './use_conversation_stream';

const mockMutateSendMessage = jest.fn();
let mockActiveStreams = new Map<string, unknown>();
const mockConversationAttachments: VersionedAttachment[] = [
  {
    id: 'screen-context',
    type: 'screen_context',
    current_version: 1,
    versions: [{ version: 1, data: { app: 'discover' }, created_at: '', content_hash: 'hash' }],
  },
];

jest.mock('../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conv-1',
}));
jest.mock('./use_conversation', () => ({
  useAgentId: () => 'agent-1',
}));
jest.mock('./chat/use_connector_selection', () => ({
  useConnectorSelection: () => ({ selectedConnector: undefined }),
}));
jest.mock('./agents/use_agent_model', () => ({ useAgentModel: () => ({ isLocked: false }) }));
jest.mock('../context/streaming/streaming_context', () => ({
  useStreamingContext: () => ({
    activeStreams: mockActiveStreams,
    mutateSendMessage: mockMutateSendMessage,
    mutateResumeRound: jest.fn(),
    cancelStream: jest.fn(),
  }),
  useStreamRecord: () => ({}),
}));

const stagedAttachment: ConversationAttachment = { id: 'attachment-1', type: 'note' };
const removeAttachments = jest.fn();

const conversationActions: ConversationActions = {
  invalidateConversation: jest.fn(),
  onExecutionStarted: jest.fn(),
  onExecutionTerminated: jest.fn(),
  refetchConversation: jest.fn(),
  deleteConversation: jest.fn(),
  renameConversation: jest.fn(),
};

describe('useConversationStream', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client: queryClient }, children);

  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveStreams = new Map();
    queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.conversations.byId('conv-1'), {
      id: 'conv-1',
      attachments: mockConversationAttachments,
    });
    jest.mocked(useConversationContext).mockReturnValue({
      isEmbeddedContext: false,
      conversationActions,
      attachments: [stagedAttachment],
      removeAttachments,
    });
  });

  it('sends the composer attachments with the message', () => {
    const { result } = renderHook(() => useConversationStream(), { wrapper });

    result.current.sendMessage({ message: 'hello', conversationId: 'conv-2' });

    expect(mockMutateSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'hello',
        conversationId: 'conv-2',
        attachments: [stagedAttachment],
        removeAttachments,
      })
    );
  });

  it("dedupes against the target conversation's cached attachments", () => {
    const { result } = renderHook(() => useConversationStream(), { wrapper });

    result.current.sendMessage({ message: 'hello', conversationId: 'conv-1' });

    expect(mockMutateSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationAttachments: mockConversationAttachments })
    );
  });

  it("does not fall back to the current conversation's attachments when targeting another conversation", () => {
    queryClient.setQueryData(queryKeys.conversations.byId('conv-2'), {
      id: 'conv-2',
      attachments: [],
    });
    const { result } = renderHook(() => useConversationStream(), { wrapper });

    result.current.sendMessage({
      message: 'hello',
      conversationId: 'conv-2',
    });

    expect(mockMutateSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-2', conversationAttachments: [] })
    );
  });
  describe('the attachments of the message being answered', () => {
    it('are the ones the active send carried', () => {
      mockActiveStreams = new Map([
        ['conv-1', { type: 'send', streamId: 's1', attachments: [stagedAttachment] }],
      ]);

      const { result } = renderHook(() => useConversationStream(), { wrapper });

      expect(result.current.inFlightAttachments).toEqual([stagedAttachment]);
    });

    it('are none when nothing is streaming', () => {
      const { result } = renderHook(() => useConversationStream(), { wrapper });

      expect(result.current.inFlightAttachments).toEqual([]);
    });

    it('are none for a stream that carried no send, such as a resumed round', () => {
      mockActiveStreams = new Map([['conv-1', { type: 'resume', streamId: 's1' }]]);

      const { result } = renderHook(() => useConversationStream(), { wrapper });

      expect(result.current.inFlightAttachments).toEqual([]);
    });
  });
});
