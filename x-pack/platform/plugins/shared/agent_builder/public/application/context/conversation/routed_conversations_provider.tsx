/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useCallback, useState, useEffect, useRef, useLayoutEffect } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { EMPTY } from 'rxjs';
import { useLocation, useParams } from 'react-router-dom';
import { useQueryClient } from '@kbn/react-query';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import { ConversationContext } from './conversation_context';
import type { LocationState } from '../../hooks/use_navigation';
import { appPaths } from '../../utils/app_paths';
import { useNavigation } from '../../hooks/use_navigation';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { useKibana } from '../../hooks/use_kibana';
import { useConversationActions } from './use_conversation_actions';
import { upsertAttachmentsIntoList } from './upsert_attachments_into_list';
import { removeAttachmentFromList } from './remove_attachment_from_list';
import { removeMatchingAttachments } from './remove_matching_attachments';
import { ConversationChangeNotifier } from './conversation_change_notifier';

interface RoutedConversationsProviderProps {
  children: React.ReactNode;
}

export const RoutedConversationsProvider: React.FC<RoutedConversationsProviderProps> = ({
  children,
}) => {
  const queryClient = useQueryClient();
  const { conversationsService, panelChat } = useAgentBuilderServices();
  const config = useObservable(panelChat?.config$ ?? EMPTY, panelChat?.config);
  const {
    services: { analytics },
  } = useKibana();
  const { conversationId: conversationIdParam, agentId: agentIdParam } = useParams<{
    conversationId?: string;
    agentId?: string;
  }>();

  const conversationId = useMemo(() => {
    return conversationIdParam === 'new' ? undefined : conversationIdParam;
  }, [conversationIdParam]);

  const agentIdFromPath = agentIdParam;

  const location = useLocation<LocationState>();
  const initialMessage = conversationId
    ? undefined
    : (config?.initialMessage ?? location.state?.initialMessage);
  const locationAttachments = location.state?.attachments;
  // Defaults to true so existing deep-link auto-send keeps working; the abort bounce-back
  // passes false to prefill the input without sending.
  const autoSendInitialMessage = config?.initialMessage
    ? (config.autoSendInitialMessage ?? false)
    : (location.state?.autoSendInitialMessage ?? true);
  const entryPointSource = location.state?.entryPointSource ?? 'direct';

  const hasFiredEntryPointRef = useRef(false);
  useEffect(() => {
    if (!conversationId || !agentIdFromPath) return;
    if (hasFiredEntryPointRef.current) return;
    hasFiredEntryPointRef.current = true;
    analytics.reportEvent(AGENT_BUILDER_EVENT_TYPES.FullscreenEntryPoint, {
      agent_id: agentIdFromPath,
      conversation_id: conversationId,
      source: entryPointSource,
    });
  }, [analytics, agentIdFromPath, conversationId, entryPointSource]);

  const { navigateToAgentBuilderUrl } = useNavigation();

  const onDeleteConversation = useCallback(
    ({ isCurrentConversation }: { isCurrentConversation: boolean }) => {
      if (isCurrentConversation) {
        // If deleting current conversation, navigate to root (redirects to last used agent)
        navigateToAgentBuilderUrl(appPaths.root);
      }
    },
    [navigateToAgentBuilderUrl]
  );

  useLayoutEffect(
    () => panelChat?.bindRoute(conversationId, agentIdFromPath, locationAttachments),
    [panelChat, conversationId, agentIdFromPath, locationAttachments]
  );

  const [localAttachments, setLocalAttachments] = useState<ConversationAttachment[] | undefined>(
    locationAttachments
  );
  const attachments = config ? config.attachments : localAttachments;
  const setAttachments = config && panelChat ? panelChat.updateAttachments : setLocalAttachments;

  // Reset attachments when navigating to a different conversation, but not on initial mount.
  // Skipping initial mount prevents the parent effect from racing with child effects (e.g.
  // stale-attachments checks in conversation.tsx) that set attachments during the same render.
  const hasMountedRef = useRef(false);
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    setLocalAttachments(locationAttachments);
  }, [conversationId, locationAttachments]);

  const conversationActions = useConversationActions({
    conversationId,
    queryClient,
    conversationsService,
    onDeleteConversation,
  });

  const upsertAttachments = useCallback(
    (nextAttachments: ConversationAttachment[]) => {
      if (nextAttachments.length === 0) {
        return;
      }
      setAttachments((prev) => upsertAttachmentsIntoList(prev, nextAttachments));
    },
    [setAttachments]
  );

  const resetAttachments = useCallback(() => {
    setAttachments(undefined);
  }, [setAttachments]);

  const removeAttachment = useCallback(
    (attachmentIndex: number) => {
      setAttachments((prev) => {
        if (!prev) return prev;
        return removeAttachmentFromList(prev, attachmentIndex);
      });
    },
    [setAttachments]
  );

  const removeAttachments = useCallback(
    (toRemove: readonly ConversationAttachment[]) => {
      setAttachments((prev) => {
        if (!prev) return prev;
        return removeMatchingAttachments(prev, toRemove);
      });
    },
    [setAttachments]
  );

  const contextValue = useMemo(
    () => ({
      conversationId,
      isEmbeddedContext: false,
      isSecondary: panelChat?.isOpen(),
      sessionTag: config?.sessionTag,
      greetingMessage: config?.greetingMessage,
      conversationStarters: config?.conversationStarters,
      browserApiTools: config?.browserApiTools,
      onSubmit: config?.onSubmit,
      resetInitialMessage: panelChat?.resetInitialMessage,
      conversationActions,
      initialMessage,
      autoSendInitialMessage,
      agentId: agentIdFromPath,
      attachments,
      upsertAttachments,
      resetAttachments,
      removeAttachment,
      removeAttachments,
    }),
    [
      conversationId,
      panelChat,
      config,
      conversationActions,
      initialMessage,
      autoSendInitialMessage,
      agentIdFromPath,
      attachments,
      upsertAttachments,
      resetAttachments,
      removeAttachment,
      removeAttachments,
    ]
  );

  return (
    <ConversationContext.Provider value={contextValue}>
      <ConversationChangeNotifier />
      {children}
    </ConversationContext.Provider>
  );
};
