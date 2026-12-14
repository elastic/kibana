/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InfiniteData } from '@kbn/react-query';
import { QueryClient } from '@kbn/react-query';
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
import {
  collectCachedThreadIds,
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

const buildThread = (id: string, title = 'Thread title', extra: Partial<Thread> = {}): Thread => ({
  id,
  user: { id: 'u', username: 'kim' },
  title,
  created_at: '2020-01-02T00:00:00.000Z',
  updated_at: '2020-01-02T00:00:00.000Z',
  read: true,
  permissions: {
    rename: true,
    delete: false,
    update_access_control: false,
    feedback: true,
  },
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
  const unpinnedKey = queryKeys.conversations.list({ agentId, pinned: false });
  const pinnedKey = queryKeys.conversations.list({ agentId, pinned: true });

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

    it('patches a nested thread inside results[].threads without modifying sibling threads', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const threadsKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });
      queryClient.setQueryData<ConversationListCache>(
        threadsKey,
        buildCache(
          buildPage([
            buildItem('parent-1', agentId, 'Parent', {
              threads: {
                results: [
                  buildThread('thread-1', 'Old title', { read: false }),
                  buildThread('thread-2', 'Other thread', { read: true }),
                ],
                total: 2,
              },
            }),
          ])
        )
      );

      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'thread-1',
        values: { title: 'Renamed thread', read: true },
      });

      const cached = queryClient.getQueryData<ConversationListCache>(threadsKey);
      const threads = cached?.pages[0].results[0].threads?.results;
      expect(threads?.[0].title).toBe('Renamed thread');
      expect(threads?.[0].read).toBe(true);
      expect(threads?.[1].title).toBe('Other thread');
      expect(threads?.[1].read).toBe(true);
    });

    it('preserves cache reference when patching a nested thread with unchanged values', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const threadsKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });
      queryClient.setQueryData<ConversationListCache>(
        threadsKey,
        buildCache(
          buildPage([
            buildItem('parent-1', agentId, 'Parent', {
              threads: {
                results: [buildThread('thread-1', 'Same title', { read: true })],
                total: 1,
              },
            }),
          ])
        )
      );
      const before = queryClient.getQueryData<ConversationListCache>(threadsKey);

      patchConversationList({
        queryClient,
        agentId,
        conversationId: 'thread-1',
        values: { title: 'Same title', read: true },
      });

      expect(queryClient.getQueryData<ConversationListCache>(threadsKey)).toBe(before);
    });

    it('patches agent-less list caches with and without threads', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const agentlessWithoutThreadsKey = queryKeys.conversations.list({ includeThreads: false });
      const agentlessWithThreadsKey = queryKeys.conversations.list({ includeThreads: true });

      queryClient.setQueryData<ConversationListCache>(
        agentlessWithoutThreadsKey,
        buildCache(buildPage([buildItem('A', agentId, 'Old title')]))
      );
      queryClient.setQueryData<ConversationListCache>(
        agentlessWithThreadsKey,
        buildCache(buildPage([buildItem('A', agentId, 'Old title')]))
      );

      patchConversationList({
        queryClient,
        conversationId: 'A',
        values: { title: 'Updated title' },
      });

      expect(
        queryClient.getQueryData<ConversationListCache>(agentlessWithoutThreadsKey)?.pages[0]
          .results[0].title
      ).toBe('Updated title');
      expect(
        queryClient.getQueryData<ConversationListCache>(agentlessWithThreadsKey)?.pages[0]
          .results[0].title
      ).toBe('Updated title');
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

    it('moves a parent row with its threads intact in includeThreads list caches', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const unpinnedWithThreadsKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });
      const pinnedWithThreadsKey = queryKeys.conversations.list({
        agentId,
        pinned: true,
        includeThreads: true,
      });
      const parentThreads = {
        results: [buildThread('thread-1', 'Nested thread')],
        total: 1,
      };

      queryClient.setQueryData<ConversationListCache>(
        unpinnedWithThreadsKey,
        buildCache(
          buildPage([buildItem('parent-1', agentId, 'Parent', { threads: parentThreads })])
        )
      );
      queryClient.setQueryData<ConversationListCache>(
        pinnedWithThreadsKey,
        buildCache(buildPage([], 1, 0))
      );

      movePinnedConversationBetweenLists({
        queryClient,
        agentId,
        conversationId: 'parent-1',
        pinned: true,
      });

      const unpinned = queryClient.getQueryData<ConversationListCache>(unpinnedWithThreadsKey);
      const pinned = queryClient.getQueryData<ConversationListCache>(pinnedWithThreadsKey);
      expect(unpinned?.pages[0].results).toHaveLength(0);
      expect(pinned?.pages[0].results).toHaveLength(1);
      expect(pinned?.pages[0].results[0].id).toBe('parent-1');
      expect(pinned?.pages[0].results[0].pinned).toBe(true);
      expect(pinned?.pages[0].results[0].threads).toEqual(parentThreads);
    });
  });

  // -------------------------------------------------------------------------
  describe('collectCachedThreadIds', () => {
    it('collects thread IDs from both list caches and single-conversation caches', () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const threadsKey = queryKeys.conversations.list({
        agentId,
        pinned: false,
        includeThreads: true,
      });

      queryClient.setQueryData<ConversationListCache>(
        threadsKey,
        buildCache(
          buildPage([
            buildItem('parent-1', agentId, 'Parent 1', {
              threads: {
                results: [buildThread('thread-1'), buildThread('thread-2')],
                total: 3,
              },
            }),
            buildItem('parent-2', agentId, 'Parent 2', {
              threads: {
                results: [buildThread('other-thread')],
                total: 1,
              },
            }),
          ])
        )
      );

      const olderThread: Conversation = {
        id: 'thread-3',
        agent_id: agentId,
        user: { id: 'u', username: 'kim' },
        title: 'Older thread outside top 5',
        created_at: '2020-01-01T00:00:00.000Z',
        updated_at: '2020-01-01T00:00:00.000Z',
        rounds: [],
        parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.thread },
      };
      const subagentChild: Conversation = {
        id: 'subagent-1',
        agent_id: agentId,
        user: { id: 'u', username: 'kim' },
        title: 'Subagent child',
        created_at: '2020-01-01T00:00:00.000Z',
        updated_at: '2020-01-01T00:00:00.000Z',
        rounds: [],
        parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
      };
      queryClient.setQueryData(queryKeys.conversations.byId('thread-3'), olderThread);
      queryClient.setQueryData(queryKeys.conversations.byId('subagent-1'), subagentChild);

      expect(Array.from(collectCachedThreadIds(queryClient, 'parent-1')).sort()).toEqual([
        'thread-1',
        'thread-2',
        'thread-3',
      ]);
    });
  });
});
