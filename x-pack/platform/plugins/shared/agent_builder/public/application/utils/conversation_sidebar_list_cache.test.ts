/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InfiniteData } from '@kbn/react-query';
import { QueryClient } from '@kbn/react-query';
import type { ConversationWithoutRounds } from '@kbn/agent-builder-common';

import type { ListConversationsResponse } from '../../../common/http_api/conversations';
import type { ConversationsService } from '../../services/conversations/conversations_service';
import { queryKeys } from '../query_keys';
import {
  insertSidebarConversationListRow,
  patchConversationList,
  removeSidebarConversationListRow,
} from './conversation_sidebar_list_cache';

type ConversationListCache = InfiniteData<ListConversationsResponse>;

const buildItem = (id: string, agentId = 'ag', title = 't'): ConversationWithoutRounds => ({
  id,
  agent_id: agentId,
  user: { id: 'u', username: 'kim' },
  title,
  created_at: '2020-01-01T00:00:00.000Z',
  updated_at: '2020-01-01T00:00:00.000Z',
});

const buildPage = (
  items: ConversationWithoutRounds[],
  page = 1,
  total?: number
): ListConversationsResponse => ({
  pagination: { total: total ?? items.length, page, per_page: 50 },
  results: items,
});

/** Wrap one or more pages in the InfiniteData envelope React Query uses. */
const buildCache = (...pages: ListConversationsResponse[]): ConversationListCache => ({
  pages,
  pageParams: pages.map((_, i) => (i === 0 ? undefined : i + 1)),
});

const buildConversationsService = (response?: ListConversationsResponse) =>
  ({
    list: jest.fn().mockResolvedValue(response ?? buildPage([])),
  }) as unknown as ConversationsService;

describe('conversation_sidebar_list_cache', () => {
  const agentId = 'ag';
  const listKey = queryKeys.conversations.byAgent(agentId);

  describe('insertSidebarConversationListRow', () => {
    it('prefetches the server list when the cache is empty, then prepends', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const existing = [buildItem('existing-1'), buildItem('existing-2')];
      const conversationsService = buildConversationsService(buildPage(existing, 1, 2));

      const inserted = await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'New conversation',
      });

      expect(inserted).toBe(true);
      expect(conversationsService.list).toHaveBeenCalledWith({ agentId, page: 1 });
      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.map((c) => c.id)).toEqual(['c1', 'existing-1', 'existing-2']);
      expect(cached?.pages[0].pagination.total).toBe(3);
    });

    it('prefetch stores data in InfiniteData shape (pages / pageParams), not a flat array', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const conversationsService = buildConversationsService(buildPage([buildItem('e1')]));

      await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'New',
      });

      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(Array.isArray(cached)).toBe(false);
      expect(cached).toHaveProperty('pages');
      expect(cached).toHaveProperty('pageParams');
    });

    it('does not prefetch when the cache already has data', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('existing-1')]))
      );
      const conversationsService = buildConversationsService();

      const inserted = await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'New conversation',
      });

      expect(inserted).toBe(true);
      expect(conversationsService.list).not.toHaveBeenCalled();
      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.map((c) => c.id)).toEqual(['c1', 'existing-1']);
    });

    it('does not duplicate an existing row and returns false', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('c1')]))
      );
      const conversationsService = buildConversationsService();

      const inserted = await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'placeholder',
      });

      expect(inserted).toBe(false);
      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results).toHaveLength(1);
    });

    it('still inserts when the prefetch fails', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const conversationsService = {
        list: jest.fn().mockRejectedValue(new Error('network')),
      } as unknown as ConversationsService;

      const inserted = await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'New conversation',
      });

      expect(inserted).toBe(true);
      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.map((c) => c.id)).toEqual(['c1']);
    });

    it('does not duplicate a row that already exists on a later loaded page', async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      // c1 is on page 2; page 1 only contains c2.
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('c2')], 1, 2), buildPage([buildItem('c1')], 2, 2))
      );
      const conversationsService = buildConversationsService();

      const inserted = await insertSidebarConversationListRow({
        queryClient,
        conversationsService,
        agentId,
        conversationId: 'c1',
        title: 'placeholder',
      });

      expect(inserted).toBe(false);
      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.map((c) => c.id)).not.toContain('c1');
      expect(cached?.pages[0].pagination.total).toBe(2);
    });
  });

  describe('removeSidebarConversationListRow', () => {
    it('removes the matching row by id and decrements total', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('c1'), buildItem('c2')], 1, 2))
      );

      removeSidebarConversationListRow({ queryClient, agentId, conversationId: 'c1' });

      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.map((c) => c.id)).toEqual(['c2']);
      expect(cached?.pages[0].pagination.total).toBe(1);
    });

    it('applies to every list variant under the list prefix', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const otherAgentKey = queryKeys.conversations.byAgent('other');
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('c1'), buildItem('c2')], 1, 2))
      );
      queryClient.setQueryData<ConversationListCache>(
        otherAgentKey,
        buildCache(buildPage([buildItem('c1', 'other')], 1, 1))
      );

      removeSidebarConversationListRow({ queryClient, agentId, conversationId: 'c1' });

      expect(
        queryClient.getQueryData<ConversationListCache>(listKey)?.pages[0].results.map((c) => c.id)
      ).toEqual(['c2']);
      expect(
        queryClient.getQueryData<ConversationListCache>(otherAgentKey)?.pages[0].results
      ).toHaveLength(0);
    });

    it('is a no-op when the cache is empty', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      removeSidebarConversationListRow({ queryClient, agentId, conversationId: 'c1' });
      expect(queryClient.getQueryData<ConversationListCache>(listKey)).toBeUndefined();
    });

    it('only decrements total in the list variant that actually contained the deleted row', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const otherAgentKey = queryKeys.conversations.byAgent('other');
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('c1'), buildItem('c2')], 1, 2))
      );
      queryClient.setQueryData<ConversationListCache>(
        otherAgentKey,
        buildCache(buildPage([buildItem('c3', 'other')], 1, 1))
      );

      removeSidebarConversationListRow({ queryClient, agentId, conversationId: 'c1' });

      const mine = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(mine?.pages[0].results.map((c) => c.id)).toEqual(['c2']);
      expect(mine?.pages[0].pagination.total).toBe(1);

      const other = queryClient.getQueryData<ConversationListCache>(otherAgentKey);
      expect(other?.pages[0].results.map((c) => c.id)).toEqual(['c3']);
      expect(other?.pages[0].pagination.total).toBe(1);
    });
  });

  describe('patchConversationList', () => {
    it('updates the title of the matching row, leaves other rows alone', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(
          buildPage([buildItem('A', agentId, 'placeholder'), buildItem('B', agentId, 'unrelated')])
        )
      );

      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'A',
        values: { title: 'Real title from server' },
      });

      const cached = queryClient.getQueryData<ConversationListCache>(listKey);
      expect(cached?.pages[0].results.find((c) => c.id === 'A')?.title).toBe(
        'Real title from server'
      );
      expect(cached?.pages[0].results.find((c) => c.id === 'B')?.title).toBe('unrelated');
    });

    it('is a no-op when the conversation is not in the list cache (preserves reference)', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('A')]))
      );
      const before = queryClient.getQueryData<ConversationListCache>(listKey);

      patchConversationList({ queryClient, agentId, conversationId: 'C', values: { title: 'x' } });

      expect(queryClient.getQueryData<ConversationListCache>(listKey)).toBe(before);
    });

    it('is a no-op when the props are already up to date (preserves reference)', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        listKey,
        buildCache(buildPage([buildItem('A', agentId, 'already-final')]))
      );
      const before = queryClient.getQueryData<ConversationListCache>(listKey);

      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'A',
        values: { title: 'already-final' },
      });

      expect(queryClient.getQueryData<ConversationListCache>(listKey)).toBe(before);
    });

    it('is a no-op when the list cache is empty / undefined', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'A',
        values: { title: 'whatever' },
      });
      expect(queryClient.getQueryData<ConversationListCache>(listKey)).toBeUndefined();
    });
  });
});
