/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { AGENTBUILDER_APP_ID } from '@kbn/agent-builder-plugin/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ApplicationStart, CoreStart } from '@kbn/core/public';

/**
 * An investigation's chat is its Agent Builder conversation, so it opens in Agent Builder's
 * sidebar rather than in a host of our own: the embeddable conversation cannot be pointed at an
 * existing conversation (it resolves one from `sessionTag` plus local storage), so embedding it
 * here could only ever start a new, empty chat.
 *
 * The href still leads to the conversation's full page, for opening it in a new tab. Its
 * agent-scoped route is built inline because Agent Builder's own `appPaths` helper is private to
 * that plugin; this mirrors what its `openFullscreenConversation` does.
 */
// Open the investigation details and collapse the conversation list, so the investigation's chat
// gets the width rather than the list of unrelated conversations.
const CONVERSATION_SEARCH = 'openConversationDetails=true&sidebarCollapsed=true';

const conversationPath = (conversationId: string, agentId?: string): string => {
  const base = agentId
    ? `/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(conversationId)}`
    : // Without an agent id, Agent Builder's legacy route resolves the conversation's own agent
      // and redirects to the canonical URL.
      `/conversations/${encodeURIComponent(conversationId)}`;
  return `${base}?${CONVERSATION_SEARCH}`;
};

export interface OpenInChat {
  /** `undefined` when there is no conversation to link to, so callers can omit the href. */
  getChatHref: (conversationId?: string, agentId?: string) => string | undefined;
  openChat: (conversationId?: string, agentId?: string) => void;
}

interface OpenInChatServices {
  application: ApplicationStart;
  agentBuilder?: AgentBuilderPluginStart;
}

/**
 * Href builder and open callback for a conversation's chat.
 *
 * Both are returned because the control is a link: the href makes the full page openable in a new
 * tab and readable on hover, while the click is intercepted to open the chat in the sidebar.
 */
export const createOpenInChat = ({
  application,
  agentBuilder,
}: OpenInChatServices): OpenInChat => ({
  getChatHref: (conversationId, agentId) => {
    if (!conversationId) {
      return undefined;
    }
    // Throws when Agent Builder is not registered, which a disabled plugin makes possible even
    // though it is a required dependency. A missing href degrades to a non-link, not a crash.
    try {
      return application.getUrlForApp(AGENTBUILDER_APP_ID, {
        path: conversationPath(conversationId, agentId),
      });
    } catch {
      return undefined;
    }
  },
  // A resumed conversation runs on its own agent, so the sidebar needs only its id.
  openChat: (conversationId) => {
    if (!conversationId) {
      return;
    }
    agentBuilder?.openChat({ conversationId });
  },
});

/** Hook flavour of {@link createOpenInChat}, for components under a Kibana context provider. */
export const useOpenInChat = (): OpenInChat => {
  const {
    services: { application, agentBuilder },
  } = useKibana<CoreStart & { agentBuilder?: AgentBuilderPluginStart }>();

  return useMemo(
    () => createOpenInChat({ application, agentBuilder }),
    [application, agentBuilder]
  );
};
