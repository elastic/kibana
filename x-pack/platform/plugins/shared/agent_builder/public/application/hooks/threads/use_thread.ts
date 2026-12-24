/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useQuery, type UseQueryResult } from '@kbn/react-query';
import type { IHttpFetchError } from '@kbn/core-http-browser';
import { AGENT_BUILDER_UI_EBT, isThread } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { GetConversationResponse } from '../../../../common/http_api/conversations';
import { queryKeys } from '../../query_keys';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useConversation } from '../use_conversation';
import { type ConversationLink, useConversationLink } from '../use_conversation_link';
import { useReportUiClick } from '../use_report_ui_click';
import { useIsThreadsEnabled } from './use_is_threads_enabled';

export const fallbackParentTitle = i18n.translate('xpack.agentBuilder.threadParent.fallbackTitle', {
  defaultMessage: 'Parent conversation',
});

export interface ThreadParent extends ConversationLink {
  id: string;
  title: string;
  /** Reports the click, then follows the link's own handler when it has one. */
  onClick: (event: React.MouseEvent) => void;
}

export const useIsThread = (): boolean => {
  const { conversation } = useConversation();
  return isThread(conversation);
};

export const useThreadParentConversation = (
  parentId: string | undefined
): UseQueryResult<GetConversationResponse, IHttpFetchError> => {
  const { conversationsService } = useAgentBuilderServices();
  const isThreadsEnabled = useIsThreadsEnabled();

  return useQuery<GetConversationResponse, IHttpFetchError>({
    queryKey: queryKeys.conversations.byId(parentId ?? ''),
    enabled: isThreadsEnabled && Boolean(parentId),
    queryFn: () => {
      if (!parentId) {
        return Promise.reject(new Error('Invalid parent conversation id'));
      }
      return conversationsService.get({ conversationId: parentId });
    },
    refetchOnMount: false,
    retryOnMount: false,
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

export interface ThreadParentAttachments {
  conversationId: string;
  attachments: VersionedAttachment[];
  /** True while the parent is being read, so a missing id is not yet known to be missing. */
  isLoading: boolean;
}

const NO_ATTACHMENTS: VersionedAttachment[] = [];

/** The parent's attachments when the current conversation is a thread, which reads but never copies them. */
export const useThreadParentAttachments = (): ThreadParentAttachments | undefined => {
  const { conversation } = useConversation();
  const parentId = isThread(conversation) ? conversation.parent_conversation?.id : undefined;
  const { data: parentConversation, isFetching } = useThreadParentConversation(parentId);
  const attachments = parentConversation?.attachments ?? NO_ATTACHMENTS;

  // `isFetching`, not `isLoading`: v4 reports `isLoading` for disabled queries, and a refresh after
  // a run can bring an attachment the cached parent does not have yet.
  return useMemo(() => {
    if (!parentId) {
      return undefined;
    }
    return { conversationId: parentId, attachments, isLoading: isFetching };
  }, [parentId, attachments, isFetching]);
};

export const useThreadParent = (): ThreadParent | undefined => {
  const isThreadsEnabled = useIsThreadsEnabled();
  const isCurrentConversationThread = useIsThread();
  const { conversation } = useConversation();

  const parentId = isCurrentConversationThread ? conversation?.parent_conversation?.id : undefined;
  const link = useConversationLink({ agentId: conversation?.agent_id, conversationId: parentId });
  const reportUiClick = useReportUiClick();

  const { data: parentConversation } = useThreadParentConversation(parentId);
  const parentTitle = parentConversation?.title;

  return useMemo(() => {
    if (!isThreadsEnabled || !parentId || !link) {
      return undefined;
    }
    return {
      ...link,
      id: parentId,
      title: parentTitle || fallbackParentTitle,
      onClick: (event: React.MouseEvent) => {
        reportUiClick({
          ebt_element: AGENT_BUILDER_UI_EBT.element.pageContent,
          ebt_action: AGENT_BUILDER_UI_EBT.action.threads.THREAD_GO_TO_PARENT,
          element_kind: 'link',
        });
        link.onClick?.(event);
      },
    };
  }, [isThreadsEnabled, parentId, link, parentTitle, reportUiClick]);
};
