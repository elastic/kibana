/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient, type InfiniteData } from '@kbn/react-query';
import { ConversationParentRelation, type Conversation } from '@kbn/agent-builder-common';
import type { ListConversationsResponse } from '../../../../common/http_api/conversations';
import type { ConversationsService } from '../../../services/conversations';
import { queryKeys } from '../../query_keys';
import { createConversationActions } from './use_conversation_actions';

const conversationId = 'conv-1';
const queryKey = queryKeys.conversations.byId(conversationId);

const buildActions = (options?: {
  activeConversationId?: string;
  onDeleteConversation?: jest.Mock;
}) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const get = jest.fn().mockResolvedValue({ id: conversationId, rounds: [] });
  const deleteFn = jest.fn().mockResolvedValue({ success: true });
  const rename = jest.fn().mockResolvedValue({ id: conversationId, title: 'Renamed' });
  const conversationsService = {
    get,
    delete: deleteFn,
    rename,
  } as unknown as ConversationsService;
  const actions = createConversationActions({
    conversationId: options?.activeConversationId ?? conversationId,
    queryClient,
    conversationsService,
    onDeleteConversation: options?.onDeleteConversation,
  });
  return { queryClient, actions, get, deleteFn, rename };
};

const cachedConversation = {
  id: conversationId,
  agent_id: 'agent-1',
  rounds: [],
} as unknown as Conversation;

describe('createConversationActions execution lifecycle', () => {
  it('onExecutionStarted refreshes the list only', () => {
    const { queryClient, actions, get } = buildActions();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    actions.onExecutionStarted();

    expect(get).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.conversations.lists });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('onExecutionTerminated refreshes the list only', () => {
    const { queryClient, actions, get } = buildActions();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    actions.onExecutionTerminated();

    expect(get).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.conversations.lists });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('refreshes the parent thread summaries when a thread starts or finishes a turn', () => {
    const { queryClient, actions } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, {
      ...cachedConversation,
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    actions.onExecutionStarted();
    actions.onExecutionTerminated();

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.threads('parent-1'),
    });
  });

  it('does not refresh parent thread summaries for a sub-agent conversation', () => {
    const { queryClient, actions } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, {
      ...cachedConversation,
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    actions.onExecutionStarted();
    actions.onExecutionTerminated();

    expect(invalidate).not.toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.threads('parent-1'),
    });
  });

  it('refetchConversation cancels an older in-flight fetch and returns a fresh response', async () => {
    const { queryClient, actions, get } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, cachedConversation);
    let finishOlder: (value: unknown) => void = () => {};
    get
      .mockImplementationOnce(() => new Promise((resolve) => (finishOlder = resolve)))
      .mockResolvedValue({ id: conversationId, rounds: [], title: 'fresh' });
    const older = queryClient
      .fetchQuery({ queryKey, queryFn: () => get({ conversationId }) })
      .catch(() => 'cancelled');

    const fresh = actions.refetchConversation();
    finishOlder({ id: conversationId, rounds: [], title: 'stale' });

    await expect(older).resolves.toBe('cancelled');
    await expect(fresh).resolves.toMatchObject({ title: 'fresh' });
    expect(get).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData<Conversation>(queryKey)?.title).toBe('fresh');
  });

  it("refetchConversation reads a thread's parent again", async () => {
    const { queryClient, actions } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, {
      ...cachedConversation,
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await actions.refetchConversation();

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.conversations.byId('parent-1'),
    });
  });

  it('refetchConversation leaves the parent of a sub-agent conversation alone', async () => {
    const { queryClient, actions } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, {
      ...cachedConversation,
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
    });
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await actions.refetchConversation();

    expect(invalidate).not.toHaveBeenCalled();
  });

  it('refetchConversation rejects on failure and leaves the cached conversation untouched', async () => {
    const { queryClient, actions, get } = buildActions();
    queryClient.setQueryData<Conversation>(queryKey, { ...cachedConversation, title: 'kept' });
    get.mockRejectedValue(new Error('boom'));

    await expect(actions.refetchConversation()).rejects.toThrow('boom');
    expect(queryClient.getQueryData<Conversation>(queryKey)?.title).toBe('kept');
  });

  it('deleteConversation drops cached thread queries and treats a child thread route as current', async () => {
    const onDeleteConversation = jest.fn();
    const { queryClient, actions } = buildActions({
      activeConversationId: 'thread-1',
      onDeleteConversation,
    });
    const listKey = queryKeys.conversations.list({
      agentId: 'agent-1',
      pinned: false,
    });

    queryClient.setQueryData<InfiniteData<ListConversationsResponse>>(listKey, {
      pages: [
        {
          pagination: { total: 1, page: 1, per_page: 50 },
          results: [
            {
              id: 'parent-1',
              agent_id: 'agent-1',
              user: { id: 'u', username: 'kim' },
              title: 'Parent',
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
              permissions: {
                rename: true,
                delete: true,
                update_access_control: true,
                feedback: true,
              },
              threads: {
                results: [
                  {
                    id: 'thread-1',
                    user: { id: 'u', username: 'kim' },
                    title: 'Thread 1',
                    created_at: '2026-01-02T00:00:00.000Z',
                    updated_at: '2026-01-02T00:00:00.000Z',
                    read: true,
                    permissions: {
                      rename: true,
                      delete: false,
                      update_access_control: false,
                      feedback: true,
                    },
                  },
                ],
                total: 1,
              },
            },
          ],
        },
      ],
      pageParams: [undefined],
    });
    queryClient.setQueryData<Conversation>(queryKeys.conversations.byId('thread-1'), {
      ...cachedConversation,
      id: 'thread-1',
      parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
    });

    await actions.deleteConversation('parent-1');

    expect(queryClient.getQueryData(queryKeys.conversations.byId('thread-1'))).toBeUndefined();
    expect(onDeleteConversation).toHaveBeenCalledWith({
      id: 'parent-1',
      isCurrentConversation: true,
    });
  });

  it('renameConversation patches the nested thread title in cached list queries', async () => {
    const { queryClient, actions } = buildActions({ activeConversationId: 'thread-1' });
    const listKey = queryKeys.conversations.list({
      agentId: 'agent-1',
      pinned: false,
    });

    queryClient.setQueryData<InfiniteData<ListConversationsResponse>>(listKey, {
      pages: [
        {
          pagination: { total: 1, page: 1, per_page: 50 },
          results: [
            {
              id: 'parent-1',
              agent_id: 'agent-1',
              user: { id: 'u', username: 'kim' },
              title: 'Parent',
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
              permissions: {
                rename: true,
                delete: true,
                update_access_control: true,
                feedback: true,
              },
              threads: {
                results: [
                  {
                    id: 'thread-1',
                    user: { id: 'u', username: 'kim' },
                    title: 'Before rename',
                    created_at: '2026-01-02T00:00:00.000Z',
                    updated_at: '2026-01-02T00:00:00.000Z',
                    read: true,
                    permissions: {
                      rename: true,
                      delete: false,
                      update_access_control: false,
                      feedback: true,
                    },
                  },
                ],
                total: 1,
              },
            },
          ],
        },
      ],
      pageParams: [undefined],
    });

    await actions.renameConversation('thread-1', 'After rename');

    const listCache = queryClient.getQueryData<InfiniteData<ListConversationsResponse>>(listKey);
    expect(listCache?.pages[0].results[0].threads?.results[0].title).toBe('After rename');
  });
});
