/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useConversationContext } from '../context/conversation/conversation_context';
import type { ConversationActions } from '../context/conversation/use_conversation_actions';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { queryKeys } from '../query_keys';
import { useConversationStream } from './use_conversation_stream';
import { useNavigation } from './use_navigation';
import { useCreateThread } from './use_create_thread';

const mockCreateThread = jest.fn();

jest.mock('../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../context/conversation/use_conversation_id', () => ({ useConversationId: jest.fn() }));
jest.mock('./use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({ conversationsService: { createThread: mockCreateThread } }),
}));
jest.mock('./use_conversation_stream', () => ({ useConversationStream: jest.fn() }));
jest.mock('./use_navigation', () => ({ useNavigation: jest.fn() }));

const thread = { id: 'thread-1', agent_id: 'agent-1', events: [] };
const sendMessage = jest.fn();
const navigateToAgentBuilderUrl = jest.fn();
const setConversationId = jest.fn();

const conversationActions: ConversationActions = {
  invalidateConversation: jest.fn(),
  onExecutionStarted: jest.fn(),
  onExecutionTerminated: jest.fn(),
  refetchConversation: jest.fn(),
  deleteConversation: jest.fn(),
  renameConversation: jest.fn(),
};

const conversationContext: ReturnType<typeof useConversationContext> = {
  isEmbeddedContext: false,
  setConversationId,
  conversationActions,
};

describe('useCreateThread', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    mockCreateThread.mockResolvedValue(thread);
    jest.mocked(useConversationId).mockReturnValue('parent-1');
    jest.mocked(useConversationContext).mockReturnValue(conversationContext);
    jest.mocked(useConversationStream).mockReturnValue({
      sendMessage,
      resumeRound: jest.fn(),
      cancel: jest.fn(),
      isResponseLoading: false,
      isResuming: false,
      pendingMessage: undefined,
      canCancel: false,
      isCancelling: false,
      isStreaming: false,
    });
    jest.mocked(useNavigation).mockReturnValue({
      createAgentBuilderUrl: jest.fn(),
      navigateToAgentBuilderUrl,
      navigateToManageConnectors: jest.fn(),
      manageConnectorsUrl: '',
    });
  });

  it('creates a thread of the current conversation', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ highlightText: 'dig into this' }));

    expect(mockCreateThread).toHaveBeenCalledWith({ parentId: 'parent-1' });
  });

  it('passes the cut event id when given', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ cutEventId: 'event-7' }));

    expect(mockCreateThread).toHaveBeenCalledWith({ parentId: 'parent-1', cutEventId: 'event-7' });
  });

  it('sends the trimmed highlight as the first message, without the composer attachments', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ highlightText: '  dig into this  ' }));

    expect(sendMessage).toHaveBeenCalledWith({
      message: 'dig into this',
      conversationId: 'thread-1',
      includeComposerAttachments: false,
    });
  });

  it('sends the composer attachments with the first message when asked to', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() =>
      result.current.mutateAsync({
        highlightText: 'dig into this',
        includeComposerAttachments: true,
      })
    );

    expect(sendMessage).toHaveBeenCalledWith({
      message: 'dig into this',
      conversationId: 'thread-1',
      includeComposerAttachments: true,
    });
  });

  it('sends no message for an empty thread', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() =>
      result.current.mutateAsync({ highlightText: '   ', includeComposerAttachments: true })
    );

    expect(sendMessage).not.toHaveBeenCalled();
    expect(navigateToAgentBuilderUrl).toHaveBeenCalled();
  });

  it('caches the thread, refreshes the list and the parent, then navigates to the thread', async () => {
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ highlightText: 'dig into this' }));

    expect(queryClient.getQueryData(queryKeys.conversations.byId('thread-1'))).toEqual(thread);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.conversations.list });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('parent-1'),
    });
    expect(navigateToAgentBuilderUrl).toHaveBeenCalledWith(
      '/agents/agent-1/conversations/thread-1'
    );
    expect(setConversationId).not.toHaveBeenCalled();
  });

  it('switches the embedded conversation by state instead of navigating', async () => {
    jest
      .mocked(useConversationContext)
      .mockReturnValue({ ...conversationContext, isEmbeddedContext: true });
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({}));

    expect(setConversationId).toHaveBeenCalledWith('thread-1');
    expect(navigateToAgentBuilderUrl).not.toHaveBeenCalled();
  });

  it('rejects without a request when there is no current conversation', async () => {
    jest.mocked(useConversationId).mockReturnValue(undefined);
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({})).rejects.toThrow(
        'Cannot create a thread without a conversation id'
      );
    });

    expect(mockCreateThread).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(navigateToAgentBuilderUrl).not.toHaveBeenCalled();
  });

  it('leaves a failed request to the caller, and neither sends nor navigates', async () => {
    mockCreateThread.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ highlightText: 'dig into this' })).rejects.toThrow(
        'boom'
      );
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(navigateToAgentBuilderUrl).not.toHaveBeenCalled();
  });

  it('refreshes the list and the parent after a failed request', async () => {
    mockCreateThread.mockRejectedValue(new Error('response lost'));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({})).rejects.toThrow('response lost');
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.conversations.list });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('parent-1'),
    });
  });
});
