/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import { isThread } from '@kbn/agent-builder-common';
import { useConversationContext } from '../../context/conversation/conversation_context';
import { queryKeys } from '../../query_keys';
import { appPaths } from '../../utils/app_paths';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useConversation } from '../use_conversation';
import { useNavigation } from '../use_navigation';
import { useIsThreadsEnabled } from './use_is_threads_enabled';

export const fallbackParentTitle = i18n.translate('xpack.agentBuilder.threadParent.fallbackTitle', {
  defaultMessage: 'Parent conversation',
});

export interface ThreadParent {
  id: string;
  title: string;
  href: string;
  onClick?: (event: React.MouseEvent) => void;
}

const isModifiedClick = (event: React.MouseEvent): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

export const useIsThread = (): boolean => {
  const { conversation } = useConversation();
  return conversation ? isThread(conversation) : false;
};

export const useThreadParent = (): ThreadParent | undefined => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const isCurrentConversationThread = useIsThread();
  const { conversation } = useConversation();
  const { isEmbeddedContext, setConversationId } = useConversationContext();
  const { createAgentBuilderUrl } = useNavigation();
  const { conversationsService } = useAgentBuilderServices();

  const parentId = conversation?.parent_conversation?.id;
  const agentId = conversation?.agent_id;

  const { data: parentConversation } = useQuery({
    queryKey: queryKeys.conversations.byId(parentId ?? ''),
    enabled: isThreadsEnabled && isCurrentConversationThread && Boolean(parentId),
    queryFn: () => {
      if (!parentId) {
        return Promise.reject(new Error('Invalid parent conversation id'));
      }
      return conversationsService.get({ conversationId: parentId });
    },
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: (failureCount, httpError: IHttpFetchError) => {
      const status = httpError?.response?.status;
      if (status === 403 || status === 404) {
        return false;
      }
      return failureCount < 3;
    },
  });
  const parentTitle = parentConversation?.title;

  return useMemo(() => {
    if (!isThreadsEnabled || !isCurrentConversationThread || !parentId || !agentId) {
      return undefined;
    }
    const parent: ThreadParent = {
      id: parentId,
      title: parentTitle || fallbackParentTitle,
      href: createAgentBuilderUrl(
        appPaths.agent.conversations.byId({ agentId, conversationId: parentId })
      ),
    };
    if (!isEmbeddedContext) {
      return parent;
    }
    return {
      ...parent,
      onClick: (event: React.MouseEvent) => {
        if (event.defaultPrevented || isModifiedClick(event)) {
          return;
        }
        event.preventDefault();
        setConversationId?.(parentId);
      },
    };
  }, [
    isThreadsEnabled,
    isCurrentConversationThread,
    parentId,
    agentId,
    parentTitle,
    isEmbeddedContext,
    setConversationId,
    createAgentBuilderUrl,
  ]);
};
