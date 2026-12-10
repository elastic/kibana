/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InfiniteData, QueryClient } from '@kbn/react-query';
import { isThread, type Conversation, type Thread } from '@kbn/agent-builder-common';
import type {
  ListConversationsResponse,
  ListConversationsResponseItem,
} from '../../../common/http_api/conversations';
import { queryKeys } from '../query_keys';

type ConversationListCache = InfiniteData<ListConversationsResponse>;

const INCLUDE_THREADS_VARIANTS = [false, true] as const;

const isSingleConversationQueryKey = (queryKey: readonly unknown[]): boolean =>
  queryKey.length === 2 &&
  queryKey[0] === queryKeys.conversations.all[0] &&
  typeof queryKey[1] === 'string' &&
  queryKey[1] !== 'list' &&
  queryKey[1] !== 'search';

/**
 * Walk every paged list variant whose key starts with queryKeys.conversations.list and apply
 * `updater` to each page's `results` array. Updates `pagination.total` by `delta`.
 */
const applyToAllListVariants = (
  queryClient: QueryClient,
  updater: (results: ListConversationsResponseItem[]) => ListConversationsResponseItem[],
  delta: number = 0
) => {
  queryClient.setQueriesData<ConversationListCache>(
    { queryKey: queryKeys.conversations.list },
    (prev) => {
      if (!prev) return prev;
      const newPages = prev.pages.map((page) => {
        const newResults = updater(page.results);
        // Only apply delta when results actually changed; otherwise a delete in
        // the unpinned list would also decrement the pinned list's total.
        if (newResults === page.results) return page;
        return {
          ...page,
          pagination: { ...page.pagination, total: Math.max(0, page.pagination.total + delta) },
          results: newResults,
        };
      });
      const pagesChanged = newPages.some((page, pageIndex) => page !== prev.pages[pageIndex]);
      return pagesChanged ? { ...prev, pages: newPages } : prev;
    }
  );
};

const patchThreadItem = (
  thread: Thread,
  values: Partial<ListConversationsResponseItem>
): Thread => {
  const patch: Partial<Thread> = {};
  let changed = false;

  if (values.title !== undefined && values.title !== thread.title) {
    patch.title = values.title;
    changed = true;
  }
  if (values.read !== undefined && values.read !== thread.read) {
    patch.read = values.read;
    changed = true;
  }
  if (values.status !== undefined && values.status !== thread.status) {
    patch.status = values.status;
    changed = true;
  }
  if (values.updated_at !== undefined && values.updated_at !== thread.updated_at) {
    patch.updated_at = values.updated_at;
    changed = true;
  }

  return changed ? { ...thread, ...patch } : thread;
};

/**
 * Update a conversation or nested thread's fields in every paged list variant.
 */
export const patchConversationList = ({
  queryClient,
  conversationId,
  values,
}: {
  queryClient: QueryClient;
  agentId?: string; // kept for call-site compatibility; patching is prefix-wide
  conversationId: string;
  values: Partial<ListConversationsResponseItem>;
}) => {
  applyToAllListVariants(queryClient, (results) => {
    let changed = false;
    const nextResults = results.map((conversation) => {
      if (conversation.id === conversationId) {
        const hasChanges = (Object.keys(values) as Array<keyof ListConversationsResponseItem>).some(
          (key) => values[key] !== conversation[key]
        );
        if (!hasChanges) return conversation;
        changed = true;
        return { ...conversation, ...values };
      }

      const threads = conversation.threads;
      if (!threads || threads.results.length === 0) return conversation;

      let threadsChanged = false;
      const nextThreads = threads.results.map((thread) => {
        if (thread.id !== conversationId) return thread;
        const updatedThread = patchThreadItem(thread, values);
        if (updatedThread !== thread) {
          threadsChanged = true;
        }
        return updatedThread;
      });

      if (!threadsChanged) return conversation;
      changed = true;
      return {
        ...conversation,
        threads: { ...threads, results: nextThreads },
      };
    });
    return changed ? nextResults : results;
  });
};

/**
 * Collects every cached thread ID belonging to `parentConversationId`, checking both
 * paged list caches (`threads.results`) and single-conversation caches (`parent_conversation.id`).
 *
 * @param queryClient - React Query client holding conversation caches.
 * @param parentConversationId - Parent conversation whose cached thread IDs should be found.
 * @returns Set of cached thread conversation IDs belonging to the parent.
 */
export const collectCachedThreadIds = (
  queryClient: QueryClient,
  parentConversationId: string
): Set<string> => {
  const threadIds = new Set<string>();

  const listEntries = queryClient.getQueriesData<ConversationListCache>({
    queryKey: queryKeys.conversations.list,
  });
  for (const [, listCache] of listEntries) {
    if (!listCache) continue;
    for (const page of listCache.pages) {
      for (const conversation of page.results) {
        if (conversation.id !== parentConversationId || !conversation.threads) continue;
        for (const thread of conversation.threads.results) {
          threadIds.add(thread.id);
        }
      }
    }
  }

  const conversationEntries = queryClient.getQueriesData<Conversation>({
    queryKey: queryKeys.conversations.all,
    predicate: (query) => isSingleConversationQueryKey(query.queryKey),
  });
  for (const [, conversation] of conversationEntries) {
    if (
      conversation &&
      isThread(conversation) &&
      conversation.parent_conversation?.id === parentConversationId
    ) {
      threadIds.add(conversation.id);
    }
  }

  return threadIds;
};

/** Mirrors the server sort order (`updated_at` desc, then `created_at` desc). */
const isListedBefore = (
  item: ListConversationsResponseItem,
  other: ListConversationsResponseItem
): boolean => {
  if (item.updated_at !== other.updated_at) return item.updated_at > other.updated_at;
  return item.created_at > other.created_at;
};

const movePinnedConversationForVariant = ({
  queryClient,
  agentId,
  conversationId,
  pinned,
  includeThreads,
}: {
  queryClient: QueryClient;
  agentId: string;
  conversationId: string;
  pinned: boolean;
  includeThreads: boolean;
}) => {
  const sourceKey = queryKeys.conversations.byAgent(agentId, {
    pinned: !pinned,
    includeThreads,
  });
  const targetKey = queryKeys.conversations.byAgent(agentId, {
    pinned,
    includeThreads,
  });

  const hasSourceCache = queryClient.getQueryData<ConversationListCache>(sourceKey) !== undefined;
  const hasTargetCache = queryClient.getQueryData<ConversationListCache>(targetKey) !== undefined;
  if (!hasSourceCache && !hasTargetCache) {
    return;
  }

  let movedRow: ListConversationsResponseItem | undefined;

  // Remove from source list.
  queryClient.setQueryData<ConversationListCache>(sourceKey, (prev) => {
    if (!prev) return prev;
    const newPages = prev.pages.map((page) => {
      const matchIndex = page.results.findIndex(
        (conversation) => conversation.id === conversationId
      );
      if (matchIndex === -1) return page;
      movedRow = page.results[matchIndex];
      return {
        ...page,
        pagination: { ...page.pagination, total: Math.max(0, page.pagination.total - 1) },
        results: [...page.results.slice(0, matchIndex), ...page.results.slice(matchIndex + 1)],
      };
    });
    const pagesChanged = newPages.some((page, pageIndex) => page !== prev.pages[pageIndex]);
    return pagesChanged ? { ...prev, pages: newPages } : prev;
  });

  if (!movedRow) {
    // The conversation wasn't in any loaded page (it's on a page not yet
    // fetched). Invalidate both lists so the server state is re-fetched on the
    // next render rather than leaving the view permanently stale.
    queryClient.invalidateQueries({ queryKey: sourceKey });
    queryClient.invalidateQueries({ queryKey: targetKey });
    return;
  }
  const row = { ...movedRow, pinned };

  // Insert into the target list at the position the server sorts it to, if it's cached.
  queryClient.setQueryData<ConversationListCache>(targetKey, (prev) => {
    if (!prev) return prev;
    const { pages } = prev;
    const isAfterRow = (item: ListConversationsResponseItem) => !isListedBefore(item, row);

    let insertPageIndex = pages.findIndex((page) => page.results.some(isAfterRow));
    let insertIndex =
      insertPageIndex === -1 ? -1 : pages[insertPageIndex].results.findIndex(isAfterRow);

    // Older than every loaded row: it belongs after them, so only add it when nothing is left
    // to load. Otherwise it appears when the later pages are fetched.
    const loadedCount = pages.reduce((sum, page) => sum + page.results.length, 0);
    const isFullyLoaded = loadedCount >= pages[0].pagination.total;
    if (insertPageIndex === -1 && isFullyLoaded) {
      insertPageIndex = pages.length - 1;
      insertIndex = pages[insertPageIndex].results.length;
    }

    return {
      ...prev,
      pages: pages.map((page, pageIndex) => {
        const pagination = { ...page.pagination, total: page.pagination.total + 1 };
        if (pageIndex !== insertPageIndex) return { ...page, pagination };
        return {
          ...page,
          pagination,
          results: [...page.results.slice(0, insertIndex), row, ...page.results.slice(insertIndex)],
        };
      }),
    };
  });
};

/**
 * Move a conversation between the pinned and unpinned list caches.
 * Called optimistically when the user pins or unpins a conversation.
 */
export const movePinnedConversationBetweenLists = ({
  queryClient,
  agentId,
  conversationId,
  pinned,
}: {
  queryClient: QueryClient;
  agentId: string;
  conversationId: string;
  /** The new pinned state. */
  pinned: boolean;
}) => {
  for (const includeThreads of INCLUDE_THREADS_VARIANTS) {
    movePinnedConversationForVariant({
      queryClient,
      agentId,
      conversationId,
      pinned,
      includeThreads,
    });
  }
};
