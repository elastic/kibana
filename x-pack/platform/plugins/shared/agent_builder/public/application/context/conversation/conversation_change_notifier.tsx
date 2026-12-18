/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { useConversation, useAgentId } from '../../hooks/use_conversation';
import { useConversationId } from './use_conversation_id';
import { useIsCurrentConversationStreaming } from '../../hooks/use_is_current_conversation_streaming';
import { useConversationListMutations } from '../../hooks/use_conversation_list_mutations';

/**
 * Publishes the active conversation to the shared `EventsService` whenever the
 * conversation id or fetch state changes, and resets it to `null` when the
 * subtree unmounts (e.g. the user navigates away from the full-page chat or
 * closes the sidebar), handing back to the other chat when both are open.
 */
export const ConversationChangeNotifier = (): null => {
  const { eventsService } = useAgentBuilderServices();
  const [chat] = useState(() => ({}));
  const conversationId = useConversationId();
  const { conversation, isError, isFetched } = useConversation();
  const agentId = useAgentId();

  const { markAsRead } = useConversationListMutations({
    routeConversationId: conversationId,
    agentId: agentId ?? '',
  });

  const isStreaming = useIsCurrentConversationStreaming();

  useEffect(() => {
    if (!conversationId) {
      eventsService.setActiveConversation(chat, { id: undefined });
      return;
    }

    if (isError) {
      eventsService.setActiveConversation(chat, { id: conversationId });
      return;
    }

    if (isFetched && conversation) {
      eventsService.setActiveConversation(chat, { id: conversationId, conversation });
    }
  }, [chat, conversationId, conversation, isError, isFetched, eventsService]);

  useEffect(() => {
    return () => {
      eventsService.clearActiveConversation(chat);
    };
  }, [chat, eventsService]);

  useEffect(() => {
    if (!isFetched || !conversation || conversation.read !== false || isStreaming) return;
    markAsRead(conversation.id);
  }, [isFetched, conversation, isStreaming, markAsRead]);

  return null;
};
