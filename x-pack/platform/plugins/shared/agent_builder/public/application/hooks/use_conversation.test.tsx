/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PropsWithChildren } from 'react';
import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Conversation, ConversationAccessControl } from '@kbn/agent-builder-common';
import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
  ConversationParentRelation,
  ConversationRoundStatus,
} from '@kbn/agent-builder-common';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { useStreamingContext, useStreamRecord } from '../context/streaming/streaming_context';
import { ConversationStreamService } from '../../services/events/conversation_stream_service';
import { queryKeys } from '../query_keys';
import {
  useConversation,
  useConversationPermissions,
  useConversationReadOnly,
  useIsThread,
} from './use_conversation';

jest.mock('../context/conversation/use_conversation_id', () => ({
  useConversationId: jest.fn(),
}));

jest.mock('../context/streaming/streaming_context', () => ({
  useStreamingContext: jest.fn(),
  useStreamRecord: jest.fn(),
}));

const mockGet = jest.fn();

jest.mock('./use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({ conversationsService: { get: mockGet } }),
}));

jest.mock('../context/conversation/conversation_context', () => ({
  useConversationContext: () => ({}),
}));

jest.mock('./use_last_agent_id', () => ({
  useLastAgentId: () => ({ agentId: undefined }),
}));

const stubConversationStreamService = new ConversationStreamService();

const mockUseConversationId = jest.mocked(useConversationId);
const mockUseStreamingContext = jest.mocked(useStreamingContext);
const mockUseStreamRecord = jest.mocked(useStreamRecord);

const conversationId = 'conversation-1';

const privateAcl: ConversationAccessControl = {
  access_mode: ConversationAccessControlMode.Private,
  entries: [],
};

const sharedAcl: ConversationAccessControl = {
  access_mode: ConversationAccessControlMode.Private,
  entries: [
    {
      type: 'user',
      id: 'alice-profile-id',
      role: ConversationAccessControlRole.Member,
      added_at: '2026-06-29T00:00:00.000Z',
    },
  ],
};

const publicAcl: ConversationAccessControl = {
  access_mode: ConversationAccessControlMode.Public,
  entries: [],
};

const createFetchedConversation = (accessControl?: ConversationAccessControl) =>
  ({
    id: conversationId,
    rounds: [{ id: 'round-1', status: ConversationRoundStatus.completed }],
    ...(accessControl ? { access_control: accessControl } : {}),
  }) as Conversation;

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const Wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return { queryClient, Wrapper };
};

describe('useConversation polling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();

    mockUseConversationId.mockReturnValue(conversationId);
    mockUseStreamingContext.mockReturnValue({
      activeStreams: new Map(),
      byConversationId: {},
      conversationStreamService: stubConversationStreamService,
      mutateSendMessage: jest.fn(),
      mutateResumeRound: jest.fn(),
      cancelStream: jest.fn(),
      mutateAttach: jest.fn(),
      detachAllStreams: jest.fn(),
    });
    mockUseStreamRecord.mockReturnValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const advance = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

  it('does not poll a private conversation with no members', async () => {
    mockGet.mockResolvedValue(createFetchedConversation(privateAcl));
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(10_000);

    expect(mockGet).toHaveBeenCalledTimes(1);

    queryClient.clear();
  });

  it('does not poll when the conversation has no access control', async () => {
    mockGet.mockResolvedValue(createFetchedConversation());
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(10_000);

    expect(mockGet).toHaveBeenCalledTimes(1);

    queryClient.clear();
  });

  it('polls a private conversation that has members', async () => {
    mockGet.mockResolvedValue(createFetchedConversation(sharedAcl));
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(2);

    queryClient.clear();
  });

  it('polls while a background sub-agent is pending on a recently written conversation', async () => {
    mockGet.mockResolvedValue({
      ...createFetchedConversation(privateAcl),
      updated_at: new Date().toISOString(),
      state: {
        background_executions: { 'child-1': { execution_id: 'child-1', status: 'running' } },
      },
    });
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(2);

    queryClient.clear();
  });

  it('stops polling for background work once the conversation has gone unwritten for longer than a run can last', async () => {
    mockGet.mockResolvedValue({
      ...createFetchedConversation(privateAcl),
      updated_at: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
      state: {
        background_executions: { 'child-1': { execution_id: 'child-1', status: 'running' } },
      },
    });
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(10_000);

    expect(mockGet).toHaveBeenCalledTimes(1);

    queryClient.clear();
  });

  it('polls a public conversation on every interval', async () => {
    mockGet.mockResolvedValue(createFetchedConversation(publicAcl));
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(2);

    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(3);

    queryClient.clear();
  });

  it('stops polling once the conversation is no longer shared', async () => {
    mockGet
      .mockResolvedValueOnce(createFetchedConversation(publicAcl))
      .mockResolvedValue(createFetchedConversation(privateAcl));
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(2);

    await advance(10_000);

    expect(mockGet).toHaveBeenCalledTimes(2);

    queryClient.clear();
  });

  const setStreaming = () => {
    mockUseStreamingContext.mockReturnValue({
      activeStreams: new Map([[conversationId, { type: 'send', streamId: 'stream-1' }]]),
      byConversationId: {},
      conversationStreamService: stubConversationStreamService,
      mutateSendMessage: jest.fn(),
      mutateResumeRound: jest.fn(),
      cancelStream: jest.fn(),
      mutateAttach: jest.fn(),
      detachAllStreams: jest.fn(),
    });
  };

  it('does not fetch a conversation while this client streams into it', async () => {
    setStreaming();
    mockGet.mockResolvedValue(createFetchedConversation(publicAcl));
    const { queryClient, Wrapper } = createWrapper();

    renderHook(() => useConversation(), { wrapper: Wrapper });
    await advance(10_000);

    expect(mockGet).not.toHaveBeenCalled();

    queryClient.clear();
  });

  it('renders the cached copy of a streaming conversation without refetching or polling it', async () => {
    setStreaming();
    mockGet.mockResolvedValue(createFetchedConversation(publicAcl));
    const { queryClient, Wrapper } = createWrapper();
    const cached = createFetchedConversation(publicAcl);
    queryClient.setQueryData(queryKeys.conversations.byId(conversationId), cached);

    const { result } = renderHook(() => useConversation(), { wrapper: Wrapper });
    await advance(10_000);

    expect(result.current.conversation).toBe(cached);
    expect(mockGet).not.toHaveBeenCalled();

    queryClient.clear();
  });

  it('fetches while the last round is awaiting a prompt', async () => {
    mockGet.mockResolvedValue(createFetchedConversation(publicAcl));
    const { queryClient, Wrapper } = createWrapper();
    queryClient.setQueryData(queryKeys.conversations.byId(conversationId), {
      id: conversationId,
      access_control: publicAcl,
      rounds: [{ id: 'round-1', status: ConversationRoundStatus.awaitingPrompt }],
    } as Conversation);

    renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(mockGet).toHaveBeenCalled());

    queryClient.clear();
  });

  it('keeps the conversation reference stable when a poll returns identical data', async () => {
    mockGet.mockImplementation(async () => createFetchedConversation(publicAcl));
    const { queryClient, Wrapper } = createWrapper();

    const { result } = renderHook(() => useConversation(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.conversation).toBeDefined());
    const firstConversation = result.current.conversation;

    await advance(5_000);

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(result.current.conversation).toBe(firstConversation);

    queryClient.clear();
  });
});

describe('threads', () => {
  const allowed = { rename: true, delete: true, update_access_control: true };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationId.mockReturnValue(conversationId);
    mockUseStreamRecord.mockReturnValue({});
    mockUseStreamingContext.mockReturnValue({
      activeStreams: new Map([[conversationId, { type: 'send', streamId: 'stream-1' }]]),
      byConversationId: {},
      conversationStreamService: stubConversationStreamService,
      mutateSendMessage: jest.fn(),
      mutateResumeRound: jest.fn(),
      cancelStream: jest.fn(),
      mutateAttach: jest.fn(),
      detachAllStreams: jest.fn(),
    });
  });

  const renderWithCached = <T,>(hook: () => T, conversation: Partial<Conversation>) => {
    const { queryClient, Wrapper } = createWrapper();
    queryClient.setQueryData(queryKeys.conversations.byId(conversationId), {
      id: conversationId,
      permissions: allowed,
      ...conversation,
    });
    return renderHook(hook, { wrapper: Wrapper });
  };

  const thread: Partial<Conversation> = {
    parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
  };

  it('reports a thread', () => {
    expect(renderWithCached(() => useIsThread(), thread).result.current).toBe(true);
  });

  it('does not report a sub-agent conversation or a top-level one as a thread', () => {
    const subagent: Partial<Conversation> = {
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
    };
    expect(renderWithCached(() => useIsThread(), subagent).result.current).toBe(false);
    expect(renderWithCached(() => useIsThread(), {}).result.current).toBe(false);
  });

  it('never offers delete or sharing on a thread, but keeps rename', () => {
    expect(renderWithCached(() => useConversationPermissions(), thread).result.current).toEqual({
      rename: true,
      delete: false,
      update_access_control: false,
    });
  });

  it('passes the server permissions through for a top-level conversation', () => {
    expect(renderWithCached(() => useConversationPermissions(), {}).result.current).toEqual(
      allowed
    );
  });
});

describe('useConversationReadOnly', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationId.mockReturnValue(conversationId);
    mockUseStreamRecord.mockReturnValue({});
  });

  const setStreaming = (isStreaming: boolean) =>
    mockUseStreamingContext.mockReturnValue({
      activeStreams: isStreaming
        ? new Map([[conversationId, { type: 'send', streamId: 'stream-1' }]])
        : new Map(),
      byConversationId: {},
      conversationStreamService: stubConversationStreamService,
      mutateSendMessage: jest.fn(),
      mutateResumeRound: jest.fn(),
      cancelStream: jest.fn(),
      mutateAttach: jest.fn(),
      detachAllStreams: jest.fn(),
    });

  it('reports loading while an opened conversation is fetched for the first time', async () => {
    setStreaming(false);
    mockGet.mockReturnValue(new Promise(() => {}));
    const { queryClient, Wrapper } = createWrapper();

    const { result } = renderHook(() => useConversationReadOnly(), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    queryClient.clear();
  });
});
