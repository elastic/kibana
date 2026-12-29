/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import { useMemo } from 'react';
import { getLinkClickProps } from '@kbn/shared-ux-utility';
import { useConversationContext } from '../context/conversation/conversation_context';
import { appPaths } from '../utils/app_paths';
import { useNavigation } from './use_navigation';

export interface ConversationLink {
  href: string;
  onClick?: (event: React.MouseEvent) => void;
}

export const useConversationLink = ({
  agentId,
  conversationId,
}: {
  agentId?: string;
  conversationId?: string;
}): ConversationLink | undefined => {
  const { isEmbeddedContext, setConversationId } = useConversationContext();
  const { createAgentBuilderUrl } = useNavigation();

  return useMemo(() => {
    if (!agentId || !conversationId) {
      return undefined;
    }
    const href = createAgentBuilderUrl(
      appPaths.agent.conversations.byId({ agentId, conversationId })
    );
    if (!isEmbeddedContext || !setConversationId) {
      return { href };
    }
    return {
      ...getLinkClickProps({
        href,
        onClick: () => setConversationId(conversationId),
      }),
      href,
    };
  }, [agentId, conversationId, isEmbeddedContext, setConversationId, createAgentBuilderUrl]);
};
