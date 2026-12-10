/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InfiniteData } from '@kbn/react-query';
import { QueryClient } from '@kbn/react-query';

import type {
  ListConversationsResponse,
  ListConversationsResponseItem,
} from '../../../common/http_api/conversations';
import { queryKeys } from '../query_keys';
import {
  movePinnedConversationBetweenLists,
  patchConversationList,
} from './conversation_sidebar_list_cache';

type ConversationListCache = InfiniteData<ListConversationsResponse>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const buildItem = (
  id: string,
  agentId = 'ag',
  title = 't',
  extra: Partial<ListConversationsResponseItem> = {}
): ListConversationsResponseItem => ({
  id,
  agent_id: agentId,
  user: { id: 'u', username: 'kim' },
  title,
  created_at: '2020-01-01T00:00:00.000Z',
  updated_at: '2020-01-01T00:00:00.000Z',
  permissions: { rename: true, delete: true, update_access_control: true, feedback: true },
  ...extra,
});

const buildPage = (
  items: ListConversationsResponseItem[],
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('conversation_sidebar_list_cache', () => {
  const agentId = 'ag';
  const unpinnedKey = queryKeys.conversations.byAgent(agentId, { pinned: false });
  const pinnedKey = queryKeys.conversations.byAgent(agentId, { pinned: true });

  // -------------------------------------------------------------------------
  describe('patchConversationList', () => {
    it('updates the title of the matching row, leaves other rows alone', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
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

      const cached = queryClient.getQueryData<ConversationListCache>(unpinnedKey);
      expect(cached?.pages[0].results.find((c) => c.id === 'A')?.title).toBe(
        'Real title from server'
      );
      expect(cached?.pages[0].results.find((c) => c.id === 'B')?.title).toBe('unrelated');
    });

    it('is a no-op when the conversation is not in the list cache (preserves reference)', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('A')]))
      );
      const before = queryClient.getQueryData<ConversationListCache>(unpinnedKey);

      patchConversationList({ queryClient, agentId, conversationId: 'C', values: { title: 'x' } });

      expect(queryClient.getQueryData<ConversationListCache>(unpinnedKey)).toBe(before);
    });

    it('is a no-op when the props are already up to date (preserves reference)', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('A', agentId, 'already-final')]))
      );
      const before = queryClient.getQueryData<ConversationListCache>(unpinnedKey);

      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'A',
        values: { title: 'already-final' },
      });

      expect(queryClient.getQueryData<ConversationListCache>(unpinnedKey)).toBe(before);
    });

    it('is a no-op when the list cache is empty / undefined', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'A',
        values: { title: 'whatever' },
      });
      expect(queryClient.getQueryData<ConversationListCache>(unpinnedKey)).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  describe('movePinnedConversationBetweenLists', () => {
    it('moves a row from the unpinned list to the pinned list', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('c1'), buildItem('c2')], 1, 2))
      );
      queryClient.setQueryData<ConversationListCache>(pinnedKey, buildCache(buildPage([], 1, 0)));

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'c1',
        pinned: true,
      });

      const unpinned = queryClient.getQueryData<ConversationListCache>(unpinnedKey);
      expect(unpinned?.pages[0].results.map((c) => c.id)).toEqual(['c2']);
      expect(unpinned?.pages[0].pagination.total).toBe(1);

      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedKey);
      expect(pinned?.pages[0].results.map((c) => c.id)).toEqual(['c1']);
      expect(pinned?.pages[0].results[0].pinned).toBe(true);
      expect(pinned?.pages[0].pagination.total).toBe(1);
    });

    it('moves a row from the pinned list to the unpinned list', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        pinnedKey,
        buildCache(buildPage([buildItem('c1', agentId, 't', { pinned: true })], 1, 1))
      );
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('c2')], 1, 1))
      );

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'c1',
        pinned: false,
      });

      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedKey);
      expect(pinned?.pages[0].results).toHaveLength(0);
      expect(pinned?.pages[0].pagination.total).toBe(0);

      const unpinned = queryClient.getQueryData<ConversationListCache>(unpinnedKey);
      expect(unpinned?.pages[0].results.map((c) => c.id)).toEqual(['c1', 'c2']);
      expect(unpinned?.pages[0].results[0].pinned).toBe(false);
      expect(unpinned?.pages[0].pagination.total).toBe(2);
    });

    it('inserts the row by updated_at instead of at the top of the target list', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(
          buildPage([buildItem('old', agentId, 't', { updated_at: '2020-01-02T00:00:00.000Z' })])
        )
      );
      queryClient.setQueryData<ConversationListCache>(
        pinnedKey,
        buildCache(
          buildPage(
            [
              buildItem('newest', agentId, 't', {
                pinned: true,
                updated_at: '2025-03-01T00:00:00.000Z',
              }),
              buildItem('oldest', agentId, 't', {
                pinned: true,
                updated_at: '2019-01-01T00:00:00.000Z',
              }),
            ],
            1,
            2
          )
        )
      );

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'old',
        pinned: true,
      });

      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedKey);
      expect(pinned?.pages[0].results.map((c) => c.id)).toEqual(['newest', 'old', 'oldest']);
      expect(pinned?.pages[0].pagination.total).toBe(3);
    });

    it('appends a row older than every loaded row when the whole list is loaded', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(
          buildPage([buildItem('old', agentId, 't', { updated_at: '2018-01-01T00:00:00.000Z' })])
        )
      );
      queryClient.setQueryData<ConversationListCache>(
        pinnedKey,
        buildCache(
          buildPage([buildItem('a', agentId, 't', { pinned: true })], 1, 2),
          buildPage([buildItem('b', agentId, 't', { pinned: true })], 2, 2)
        )
      );

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'old',
        pinned: true,
      });

      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedKey);
      expect(pinned?.pages.map((p) => p.results.map((c) => c.id))).toEqual([['a'], ['b', 'old']]);
    });

    it('skips inserting a row older than every loaded row when more pages remain', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(
          buildPage([buildItem('old', agentId, 't', { updated_at: '2018-01-01T00:00:00.000Z' })])
        )
      );
      queryClient.setQueryData<ConversationListCache>(
        pinnedKey,
        buildCache(buildPage([buildItem('a', agentId, 't', { pinned: true })], 1, 60))
      );

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'old',
        pinned: true,
      });

      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedKey);
      expect(pinned?.pages[0].results.map((c) => c.id)).toEqual(['a']);
      expect(pinned?.pages[0].pagination.total).toBe(61);
    });

    it('is a no-op on the target when the source conversation is not found', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('c2')], 1, 1))
      );
      const initialPinnedCache = buildCache(buildPage([], 1, 0));
      queryClient.setQueryData<ConversationListCache>(pinnedKey, initialPinnedCache);

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'not-there',
        pinned: true,
      });

      // Target list data must be untouched (invalidateQueries only marks stale,
      // it does not remove or overwrite stored data).
      expect(queryClient.getQueryData<ConversationListCache>(pinnedKey)).toBe(initialPinnedCache);
    });

    it('invalidates both lists when the conversation is not in any loaded page', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      // 60 total conversations but only page 1 (50 items) is loaded; c-offpage is on page 2.
      queryClient.setQueryData<ConversationListCache>(
        unpinnedKey,
        buildCache(buildPage([buildItem('c2')], 1, 60))
      );
      queryClient.setQueryData<ConversationListCache>(pinnedKey, buildCache(buildPage([], 1, 0)));

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'c-offpage',
        pinned: true,
      });

      expect(queryClient.getQueryState(unpinnedKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(pinnedKey)?.isInvalidated).toBe(true);
    });

    it('preserves the source cache reference when no page was modified', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const sourceCache = buildCache(buildPage([buildItem('c2')], 1, 60));
      queryClient.setQueryData<ConversationListCache>(unpinnedKey, sourceCache);

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'c-offpage', // not in any loaded page
        pinned: true,
      });

      // The updater must return the original `prev` reference, not a new object.
      expect(queryClient.getQueryData<ConversationListCache>(unpinnedKey)).toBe(sourceCache);
    });
  });
});
