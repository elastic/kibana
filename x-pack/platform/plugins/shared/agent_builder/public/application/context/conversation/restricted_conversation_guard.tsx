/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { useConversation } from '../../hooks/use_conversation';
import { useEffectiveSpaceDefaultAgent } from '../../hooks/use_space_default_agent';
import { RedirectLoading } from '../../components/redirects/redirect_loading';
import { useConversationContext } from './conversation_context';

/**
 * Keeps restricted users of the embedded chat on their space's default agent: a restored
 * conversation of another agent is replaced by a new chat.
 */
export const RestrictedConversationGuard: React.FC<React.PropsWithChildren<{}>> = ({
  children,
}) => {
  const { conversationId, setConversationId } = useConversationContext();
  const { effectiveDefaultAgentId, isRestricted } = useEffectiveSpaceDefaultAgent();
  const { conversation, isFetching, isError } = useConversation();
  const restoredConversationIdRef = useRef(conversationId);

  // The restored conversation is checked once. After that, chats come from the pinned history.
  useEffect(() => {
    if (conversationId !== restoredConversationIdRef.current || conversation || isError) {
      restoredConversationIdRef.current = undefined;
    }
  }, [conversationId, conversation, isError]);

  const isPinned = isRestricted && Boolean(effectiveDefaultAgentId);
  const isOtherAgentConversation =
    isPinned && Boolean(conversation) && conversation?.agent_id !== effectiveDefaultAgentId;

  useEffect(() => {
    if (isOtherAgentConversation) {
      setConversationId?.(undefined);
    }
  }, [isOtherAgentConversation, setConversationId]);

  const isCheckingRestoredConversation =
    isPinned &&
    Boolean(conversationId) &&
    conversationId === restoredConversationIdRef.current &&
    !conversation &&
    isFetching;
  if (isCheckingRestoredConversation || isOtherAgentConversation) {
    return <RedirectLoading data-test-subj="agentBuilderRestrictedConversationGuardLoading" />;
  }

  return <>{children}</>;
};
