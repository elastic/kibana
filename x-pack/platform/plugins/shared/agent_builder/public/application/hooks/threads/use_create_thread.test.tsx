/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { EventActorType, TimelineEventType, type Conversation } from '@kbn/agent-builder-common';
import { useConversationContext } from '../../context/conversation/conversation_context';
import type { ConversationActions } from '../../context/conversation/use_conversation_actions';
import { createExecutionTerminatedEvent } from '../../components/conversations/timeline/items/execution_terminated_event.factory';
import { createUserMessageEvent } from '../../components/conversations/timeline/items/user_message_event.factory';
import { queryKeys } from '../../query_keys';
import { useConversationStream } from '../use_conversation_stream';
import { useNavigation } from '../use_navigation';
import { useCreateThread } from './use_create_thread';

const mockCreateThread = jest.fn();

jest.mock('../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('../use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({ conversationsService: { createThread: mockCreateThread } }),
}));
jest.mock('../use_conversation_stream', () => ({ useConversationStream: jest.fn() }));
jest.mock('../use_navigation', () => ({ useNavigation: jest.fn() }));

const thread = {
  id: 'thread-1',
  agent_id: 'agent-1',
  title: '',
  created_at: '2025-01-01T00:00:00.000Z',
  updated_at: '2025-01-01T00:00:00.000Z',
  events: [],
};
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
  conversationId: 'parent-1',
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
    jest.mocked(useConversationContext).mockReturnValue(conversationContext);
    jest.mocked(useConversationStream).mockReturnValue({
      sendMessage,
      resumeRound: jest.fn(),
      cancel: jest.fn(),
      isResponseLoading: false,
      isResuming: false,
      pendingMessage: undefined,
      unsentInput: undefined,
      setUnsentInput: jest.fn(),
      clearUnsentInput: jest.fn(),
      canCancel: false,
      isCancelling: false,
      inFlightAttachments: [],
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

    await act(() => result.current.mutateAsync({ message: 'dig into this' }));

    expect(mockCreateThread).toHaveBeenCalledWith({ parentConversationId: 'parent-1' });
  });

  it('passes the cut event id when given', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ cutEventId: 'event-7' }));

    expect(mockCreateThread).toHaveBeenCalledWith({
      parentConversationId: 'parent-1',
      cutEventId: 'event-7',
    });
  });

  it('sends the trimmed message after caching the thread', async () => {
    let cachedAtSend: unknown;
    sendMessage.mockImplementationOnce(() => {
      cachedAtSend = queryClient.getQueryData(queryKeys.conversations.byId('thread-1'));
    });
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ message: '  dig into this  ' }));

    expect(sendMessage).toHaveBeenCalledWith({
      message: 'dig into this',
      conversationId: 'thread-1',
    });
    expect(cachedAtSend).toEqual(thread);
  });

  it('sends no message for an empty thread', async () => {
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ message: '   ' }));

    expect(sendMessage).not.toHaveBeenCalled();
    expect(navigateToAgentBuilderUrl).toHaveBeenCalled();
  });

  it('caches the thread, refreshes the list and the parent, then navigates to the thread', async () => {
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(() => result.current.mutateAsync({ message: 'dig into this' }));

    expect(queryClient.getQueryData(queryKeys.conversations.byId('thread-1'))).toEqual(thread);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.conversations.lists });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('parent-1'),
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.threads('parent-1'),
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
    jest
      .mocked(useConversationContext)
      .mockReturnValue({ ...conversationContext, conversationId: undefined });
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

  it('leaves a failed request to the caller, and does not send, invalidate, or navigate', async () => {
    mockCreateThread.mockRejectedValue(new Error('boom'));
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCreateThread(), { wrapper });

    await act(async () => {
      await expect(result.current.mutateAsync({ message: 'dig into this' })).rejects.toThrow(
        'boom'
      );
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(navigateToAgentBuilderUrl).not.toHaveBeenCalled();
  });

  it('refreshes the originating parent and uses its sender when the conversation changes mid-request', async () => {
    let resolveRequest: (value: typeof thread) => void = () => {};
    mockCreateThread.mockReturnValue(
      new Promise<typeof thread>((resolve) => {
        resolveRequest = resolve;
      })
    );
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const { result, rerender } = renderHook(() => useCreateThread(), { wrapper });

    let pendingRequest: Promise<unknown>;
    act(() => {
      pendingRequest = result.current.mutateAsync({ message: 'dig into this' });
    });
    await waitFor(() =>
      expect(mockCreateThread).toHaveBeenCalledWith({ parentConversationId: 'parent-1' })
    );

    const otherSendMessage = jest.fn();
    jest
      .mocked(useConversationContext)
      .mockReturnValue({ ...conversationContext, conversationId: 'other-conv' });
    jest.mocked(useConversationStream).mockReturnValue({
      sendMessage: otherSendMessage,
      resumeRound: jest.fn(),
      cancel: jest.fn(),
      isResponseLoading: false,
      isResuming: false,
      pendingMessage: undefined,
      unsentInput: undefined,
      setUnsentInput: jest.fn(),
      clearUnsentInput: jest.fn(),
      canCancel: false,
      isCancelling: false,
      inFlightAttachments: [],
      isStreaming: false,
    });
    rerender();

    await act(async () => {
      resolveRequest(thread);
      await pendingRequest;
    });

    expect(sendMessage).toHaveBeenCalledWith({
      message: 'dig into this',
      conversationId: 'thread-1',
    });
    expect(otherSendMessage).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('parent-1'),
    });
    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('other-conv'),
    });
  });

  describe('the cached parent', () => {
    const threadStarted = {
      id: 'thread_started::thread-1',
      type: TimelineEventType.threadStarted,
      created_at: '2025-01-01T00:00:00.000Z',
      actor: { type: EventActorType.user, id: 'user-1' },
      data: {},
    };

    const cachedParentEvents = () =>
      queryClient.getQueryData<Conversation>(queryKeys.conversations.byId('parent-1'))?.events;

    beforeEach(() => {
      queryClient.setQueryData(queryKeys.conversations.byId('parent-1'), {
        id: 'parent-1',
        events: [
          createUserMessageEvent({ id: 'user-1' }),
          createExecutionTerminatedEvent({ id: 'term-1', execution_id: 'exec-1' }),
          createUserMessageEvent({ id: 'user-2' }),
          createExecutionTerminatedEvent({ id: 'term-2', execution_id: 'exec-2' }),
          createUserMessageEvent({ id: 'user-3' }),
        ],
      });
    });

    it.each([
      ['the given cut event', { cutEventId: 'term-1' }, 'term-1'],
      ['the last event a thread can start at when none is given', {}, 'term-2'],
    ])('records the thread at %s', async (_label, vars, expectedCutEventId) => {
      mockCreateThread.mockResolvedValue({ ...thread, events: [threadStarted] });
      const { result } = renderHook(() => useCreateThread(), { wrapper });

      await act(() => result.current.mutateAsync(vars));

      expect(cachedParentEvents()?.at(-1)).toEqual({
        id: 'thread_created::thread-1',
        type: TimelineEventType.threadCreated,
        created_at: threadStarted.created_at,
        actor: threadStarted.actor,
        data: { conversation_id: 'thread-1', cut_event_id: expectedCutEventId },
      });
    });

    it('is left as is when the new thread has no thread_started event', async () => {
      const { result } = renderHook(() => useCreateThread(), { wrapper });

      await act(() => result.current.mutateAsync({}));

      expect(cachedParentEvents()).toHaveLength(5);
    });
  });
});
