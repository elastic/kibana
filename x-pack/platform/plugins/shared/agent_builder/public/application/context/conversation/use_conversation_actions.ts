/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { QueryClient } from '@kbn/react-query';
import { isThread, type Conversation } from '@kbn/agent-builder-common';
import type { ConversationsService } from '../../../services/conversations';
import { queryKeys } from '../../query_keys';
import {
  collectCachedThreadIds,
  patchConversationList,
} from '../../utils/conversation_sidebar_list_cache';

export interface ConversationActions {
  invalidateConversation: () => void;
  onExecutionStarted: () => void;
  onExecutionTerminated: () => void;
  refetchConversation: () => Promise<Conversation>;
  deleteConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
}

interface UseConversationActionsParams {
  conversationId?: string;
  queryClient: QueryClient;
  conversationsService: ConversationsService;
  onDeleteConversation?: (params: { id: string; isCurrentConversation: boolean }) => void;
}

export const invalidateParentThreads = (
  queryClient: QueryClient,
  conversation?: Pick<Conversation, 'parent_conversation'>
): void => {
  const parentId = isThread(conversation) ? conversation?.parent_conversation?.id : undefined;
  if (parentId) {
    queryClient.invalidateQueries({ queryKey: queryKeys.conversations.threads(parentId) });
  }
};

export const createConversationActions = ({
  conversationId,
  queryClient,
  conversationsService,
  onDeleteConversation,
}: UseConversationActionsParams): ConversationActions => {
  const queryKey = queryKeys.conversations.byId(conversationId ?? '');

  // `fetchQuery` rather than `invalidateQueries`: it fetches whether or not an observer is mounted
  // and resolves with the response, which the completion release needs.
  const fetchConversation = () => {
    if (!conversationId) {
      return Promise.reject(new Error('Invalid conversation id'));
    }
    return queryClient.fetchQuery({
      queryKey,
      queryFn: () => conversationsService.get({ conversationId }),
    });
  };
  const refreshConversationList = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.conversations.lists });
  };
  const refreshParentThreads = () => {
    invalidateParentThreads(queryClient, queryClient.getQueryData<Conversation>(queryKey));
  };
  // A thread reads its parent's attachments and the server reads them fresh on every run, so the
  // cached parent is read again with the thread. Started first so it is in flight when the thread
  // lands.
  const refreshParentConversation = () => {
    const conversation = queryClient.getQueryData<Conversation>(queryKey);
    const parentId = isThread(conversation) ? conversation?.parent_conversation?.id : undefined;
    if (parentId) {
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.byId(parentId) });
    }
  };

  return {
    invalidateConversation: () => {
      queryClient.invalidateQueries({ queryKey });
    },

    onExecutionStarted: () => {
      refreshConversationList();
      refreshParentThreads();
    },

    onExecutionTerminated: () => {
      refreshConversationList();
      refreshParentThreads();
    },

    // A request already in flight was sent before the execution was persisted and would be
    // returned by `fetchQuery` as-is; cancel it so the response reflects the completed execution.
    refetchConversation: () => {
      refreshParentConversation();
      return queryClient.cancelQueries({ queryKey }).then(fetchConversation);
    },

    deleteConversation: async (id: string) => {
      await conversationsService.delete({ conversationId: id });

      const threadIds = collectCachedThreadIds(queryClient, id);
      const isCurrentConversation =
        conversationId === id || (conversationId !== undefined && threadIds.has(conversationId));

      queryClient.removeQueries({ queryKey: queryKeys.conversations.byId(id) });
      for (const threadId of threadIds) {
        queryClient.removeQueries({ queryKey: queryKeys.conversations.byId(threadId) });
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all });

      if (onDeleteConversation) {
        onDeleteConversation({ id, isCurrentConversation });
      }
    },
    renameConversation: async (id: string, title: string) => {
      await conversationsService.rename({ conversationId: id, title });

      const conversationQueryKey = queryKeys.conversations.byId(id);
      const currentConversation = queryClient.getQueryData<Conversation>(conversationQueryKey);
      if (currentConversation) {
        queryClient.setQueryData<Conversation>(conversationQueryKey, {
          ...currentConversation,
          title,
        });
      }

      patchConversationList({ queryClient, conversationId: id, values: { title } });
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all });
    },
  };
};

export const useConversationActions = ({
  conversationId,
  queryClient,
  conversationsService,
  onDeleteConversation,
}: UseConversationActionsParams): ConversationActions => {
  const conversationActions = useMemo(
    () =>
      createConversationActions({
        conversationId,
        queryClient,
        conversationsService,
        onDeleteConversation,
      }),
    [conversationId, queryClient, conversationsService, onDeleteConversation]
  );

  return conversationActions;
};
