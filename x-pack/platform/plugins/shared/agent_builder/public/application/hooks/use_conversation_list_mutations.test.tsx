/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@kbn/react-query';
import {
  ConversationParentRelation,
  type Conversation,
  type Thread,
} from '@kbn/agent-builder-common';
import type {
  ListConversationsResponse,
  ListConversationsResponseItem,
} from '../../../common/http_api/conversations';
import { queryKeys } from '../query_keys';
import { appPaths } from '../utils/app_paths';
import { useConversationListMutations } from './use_conversation_list_mutations';

const mockDelete = jest.fn();
const mockRename = jest.fn();
const mockUpdateReadStatus = jest.fn();
const mockUpdatePinnedStatus = jest.fn();
const mockNavigateToAgentBuilderUrl = jest.fn();
const mockAddErrorToast = jest.fn();

jest.mock('./use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    conversationsService: {
      delete: mockDelete,
      rename: mockRename,
      updateReadStatus: mockUpdateReadStatus,
      updatePinnedStatus: mockUpdatePinnedStatus,
    },
  }),
}));

jest.mock('./use_navigation', () => ({
  useNavigation: () => ({
    navigateToAgentBuilderUrl: mockNavigateToAgentBuilderUrl,
  }),
}));

jest.mock('./use_toasts', () => ({
  useToasts: () => ({
    addErrorToast: mockAddErrorToast,
  }),
}));

const agentId = 'agent-1';

const buildThread = (id: string, title = 'Thread title'): Thread => ({
  id,
  user: { id: 'u-1', username: 'kim' },
  title,
  created_at: '2026-01-02T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  read: true,
  permissions: {
    rename: true,
    delete: false,
    update_access_control: false,
    feedback: true,
  },
});

const buildListItem = (
  id: string,
  title: string,
  threads: Thread[] = []
): ListConversationsResponseItem => ({
  id,
  agent_id: agentId,
  user: { id: 'u-1', username: 'kim' },
  title,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  permissions: { rename: true, delete: true, update_access_control: true, feedback: true },
  threads: { results: threads, total: threads.length },
});

const buildConversation = (id: string, overrides: Partial<Conversation> = {}): Conversation => ({
  id,
  agent_id: agentId,
  user: { id: 'u-1', username: 'kim' },
  title: `Title ${id}`,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  rounds: [],
  ...overrides,
});

const createWrapper = (queryClient: QueryClient) => {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = 'UseConversationListMutationsWrapper';
  return Wrapper;
};

describe('useConversationListMutations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDelete.mockResolvedValue({ success: true });
    mockRename.mockResolvedValue({ id: 'conv-1', title: 'Renamed' });
    mockUpdateReadStatus.mockResolvedValue({ id: 'conv-1', read: true });
    mockUpdatePinnedStatus.mockResolvedValue({ id: 'conv-1', pinned: true });
  });

  describe('deleteConversation', () => {
    it('removes cached queries for the parent and all of its threads, and navigates to root when viewing a child thread', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const listKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });

      queryClient.setQueryData<InfiniteData<ListConversationsResponse>>(listKey, {
        pages: [
          {
            pagination: { total: 1, page: 1, per_page: 50 },
            results: [buildListItem('parent-1', 'Parent', [buildThread('thread-1')])],
          },
        ],
        pageParams: [undefined],
      });
      queryClient.setQueryData(
        queryKeys.conversations.byId('parent-1'),
        buildConversation('parent-1')
      );
      queryClient.setQueryData(
        queryKeys.conversations.byId('thread-1'),
        buildConversation('thread-1', {
          parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );
      queryClient.setQueryData(
        queryKeys.conversations.byId('thread-older'),
        buildConversation('thread-older', {
          parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );
      queryClient.setQueryData(
        queryKeys.conversations.byId('unrelated'),
        buildConversation('unrelated')
      );

      const { result } = renderHook(
        () => useConversationListMutations({ routeConversationId: 'thread-older', agentId }),
        { wrapper: createWrapper(queryClient) }
      );

      await act(async () => {
        await result.current.deleteConversation('parent-1');
      });

      expect(queryClient.getQueryData(queryKeys.conversations.byId('parent-1'))).toBeUndefined();
      expect(queryClient.getQueryData(queryKeys.conversations.byId('thread-1'))).toBeUndefined();
      expect(
        queryClient.getQueryData(queryKeys.conversations.byId('thread-older'))
      ).toBeUndefined();
      expect(queryClient.getQueryData(queryKeys.conversations.byId('unrelated'))).toBeDefined();
      expect(mockNavigateToAgentBuilderUrl).toHaveBeenCalledWith(appPaths.root);
    });

    it('does not navigate when deleting a parent while viewing an unrelated conversation', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData(
        queryKeys.conversations.byId('thread-1'),
        buildConversation('thread-1', {
          parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
        })
      );

      const { result } = renderHook(
        () => useConversationListMutations({ routeConversationId: 'unrelated', agentId }),
        { wrapper: createWrapper(queryClient) }
      );

      await act(async () => {
        await result.current.deleteConversation('parent-1');
      });

      expect(queryClient.getQueryData(queryKeys.conversations.byId('thread-1'))).toBeUndefined();
      expect(mockNavigateToAgentBuilderUrl).not.toHaveBeenCalled();
    });
  });

  describe('renameConversation', () => {
    it('optimistically updates a nested thread title in both byId and list caches', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const listKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });

      queryClient.setQueryData<InfiniteData<ListConversationsResponse>>(listKey, {
        pages: [
          {
            pagination: { total: 1, page: 1, per_page: 50 },
            results: [buildListItem('parent-1', 'Parent', [buildThread('thread-1', 'Old thread')])],
          },
        ],
        pageParams: [undefined],
      });
      queryClient.setQueryData(
        queryKeys.conversations.byId('thread-1'),
        buildConversation('thread-1', { title: 'Old thread' })
      );

      const { result } = renderHook(
        () => useConversationListMutations({ routeConversationId: 'thread-1', agentId }),
        { wrapper: createWrapper(queryClient) }
      );

      await act(async () => {
        await result.current.renameConversation('thread-1', 'New thread title');
      });

      expect(
        queryClient.getQueryData<Conversation>(queryKeys.conversations.byId('thread-1'))?.title
      ).toBe('New thread title');
      const listCache = queryClient.getQueryData<InfiniteData<ListConversationsResponse>>(listKey);
      expect(listCache?.pages[0].results[0].threads?.results[0].title).toBe('New thread title');
    });
  });
});
