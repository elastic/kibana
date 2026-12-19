/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { UseQueryResult } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import type { Conversation } from '@kbn/agent-builder-common';
import { isThread } from '@kbn/agent-builder-common';
import { queryKeys } from '../../query_keys';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useConversation } from '../use_conversation';
import { type ConversationLink, useConversationLink } from '../use_conversation_link';
import { useIsThreadsEnabled } from './use_is_threads_enabled';

export const fallbackParentTitle = i18n.translate('xpack.agentBuilder.threadParent.fallbackTitle', {
  defaultMessage: 'Parent conversation',
});

export interface ThreadParent extends ConversationLink {
  id: string;
  title: string;
}

export const useIsThread = (): boolean => {
  const { conversation } = useConversation();
  return isThread(conversation);
};

/** The parent conversation of a thread, read once and shared by everything that shows it. */
export const useThreadParentConversation = (
  parentId: string | undefined
): UseQueryResult<Conversation, IHttpFetchError> => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const { conversationsService } = useAgentBuilderServices();

  return useQuery<Conversation, IHttpFetchError>({
    queryKey: queryKeys.conversations.byId(parentId ?? ''),
    enabled: isThreadsEnabled && Boolean(parentId),
    queryFn: () => {
      if (!parentId) {
        return Promise.reject(new Error('Invalid parent conversation id'));
      }
      return conversationsService.get({ conversationId: parentId });
    },
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (failureCount, httpError) => {
      const status = httpError?.response?.status;
      if (status === 403 || status === 404) {
        return false;
      }
      return failureCount < 3;
    },
  });
};

export const useThreadParent = (): ThreadParent | undefined => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const isCurrentConversationThread = useIsThread();
  const { conversation } = useConversation();

  const parentId = conversation?.parent_conversation?.id;
  const link = useConversationLink({ agentId: conversation?.agent_id, conversationId: parentId });

  const { data: parentConversation } = useThreadParentConversation(
    isCurrentConversationThread ? parentId : undefined
  );
  const parentTitle = parentConversation?.title;

  return useMemo(() => {
    if (!isThreadsEnabled || !isCurrentConversationThread || !parentId || !link) {
      return undefined;
    }
    return { ...link, id: parentId, title: parentTitle || fallbackParentTitle };
  }, [isThreadsEnabled, isCurrentConversationThread, parentId, link, parentTitle]);
};
