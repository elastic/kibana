/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InfiniteData, QueryClient } from '@kbn/react-query';
import { produce } from 'immer-v9';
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

const patchThreadItem = (thread: Thread, values: Partial<ListConversationsResponseItem>): void => {
  if (values.title !== undefined) {
    thread.title = values.title;
  }
  if (values.read !== undefined) {
    thread.read = values.read;
  }
  if (values.status !== undefined) {
    thread.status = values.status;
  }
  if (values.updated_at !== undefined) {
    thread.updated_at = values.updated_at;
  }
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
  queryClient.setQueriesData<ConversationListCache>(
    { queryKey: queryKeys.conversations.lists },
    (prev) => {
      if (!prev) return prev;
      return produce(prev, (draft) => {
        draft.pages.forEach((page) => {
          page.results.forEach((conversation) => {
            if (conversation.id === conversationId) {
              Object.assign(conversation, values);
              return;
            }
            const matchingThread = conversation.threads?.results.find(
              (thread) => thread.id === conversationId
            );
            if (matchingThread) {
              patchThreadItem(matchingThread, values);
            }
          });
        });
      });
    }
  );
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
    queryKey: queryKeys.conversations.lists,
  });
  listEntries.forEach(([, listCache]) => {
    listCache?.pages.forEach((page) => {
      page.results.forEach((conversation) => {
        if (conversation.id !== parentConversationId) return;
        conversation.threads?.results.forEach((thread) => {
          threadIds.add(thread.id);
        });
      });
    });
  });

  const conversationEntries = queryClient.getQueriesData<Conversation>({
    queryKey: queryKeys.conversations.all,
    predicate: (query) => isSingleConversationQueryKey(query.queryKey),
  });
  conversationEntries.forEach(([, conversation]) => {
    if (
      conversation &&
      isThread(conversation) &&
      conversation.parent_conversation?.id === parentConversationId
    ) {
      threadIds.add(conversation.id);
    }
  });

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
  const sourceKey = queryKeys.conversations.list({
    agentId,
    pinned: !pinned,
    includeThreads,
  });
  const targetKey = queryKeys.conversations.list({
    agentId,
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
    return produce(prev, (draft) => {
      draft.pages.forEach((page, pageIndex) => {
        const matchIndex = page.results.findIndex(
          (conversation) => conversation.id === conversationId
        );
        if (matchIndex === -1) return;
        movedRow = prev.pages[pageIndex].results[matchIndex];
        page.results.splice(matchIndex, 1);
        page.pagination.total = Math.max(0, page.pagination.total - 1);
      });
    });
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
    return produce(prev, (draft) => {
      const { pages } = draft;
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

      pages.forEach((page, pageIndex) => {
        page.pagination.total += 1;
        if (pageIndex === insertPageIndex) {
          page.results.splice(insertIndex, 0, row);
        }
      });
    });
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
  INCLUDE_THREADS_VARIANTS.forEach((includeThreads) => {
    movePinnedConversationForVariant({
      queryClient,
      agentId,
      conversationId,
      pinned,
      includeThreads,
    });
  });
};
