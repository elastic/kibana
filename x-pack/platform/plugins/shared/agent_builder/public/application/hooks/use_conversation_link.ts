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
  /** The conversation in the Agent Builder app. Kibana handles it as in-app navigation. */
  href: string;
  /** Set only when embedded: opens the conversation in place instead of leaving for the app. */
  onClick?: (event: React.MouseEvent) => void;
}

/**
 * A link to another conversation that works both in the app and embedded.
 *
 * @param target - The conversation to link to and the agent it belongs to.
 * @returns The link, or undefined until both ids are known.
 */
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
