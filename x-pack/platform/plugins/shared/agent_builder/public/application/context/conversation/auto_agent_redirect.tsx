/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import type { Conversation } from '@kbn/agent-builder-common';
import { i18n } from '@kbn/i18n';
import { agentBuilderAutoAgentId } from '@kbn/agent-builder-common';
import { AGENTBUILDER_APP_ID } from '../../../../common/features';
import { useConversation } from '../../hooks/use_conversation';
import { useAgentBuilderAgentById } from '../../hooks/agents/use_agent_by_id';
import { useIsCurrentConversationStreaming } from '../../hooks/use_is_current_conversation_streaming';
import { useKibana } from '../../hooks/use_kibana';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { queryKeys } from '../../query_keys';
import { appPaths } from '../../utils/app_paths';
import { useConversationId } from './use_conversation_id';

const POLL_INTERVAL_MS = 1500;

/**
 * A conversation started with the "Auto" agent is moved to the agent picked for its first
 * message when that message is sent. While that first run streams, the conversation query is off
 * (the live events are its source of truth), so this reads the stored agent itself and copies it
 * into the cached conversation, which shows the picked agent on the run and says which one it
 * is. Once the run ends, it moves the page to that agent.
 */
export const AutoAgentRedirect = ({ agentIdFromPath }: { agentIdFromPath?: string }): null => {
  const conversationId = useConversationId();
  const { conversation } = useConversation();
  const isStreaming = useIsCurrentConversationStreaming();
  const queryClient = useQueryClient();
  const { conversationsService } = useAgentBuilderServices();
  const {
    services: { application, notifications },
  } = useKibana();

  const isAutoPath = agentIdFromPath === agentBuilderAutoAgentId;
  const conversationAgentId = conversation?.agent_id;
  const pickedAgentId =
    conversationAgentId && conversationAgentId !== agentBuilderAutoAgentId
      ? conversationAgentId
      : undefined;
  const { agent: pickedAgent } = useAgentBuilderAgentById(isAutoPath ? pickedAgentId : undefined);

  useEffect(() => {
    if (!isAutoPath || !conversationId || pickedAgentId || !isStreaming) return;
    const queryKey = queryKeys.conversations.byId(conversationId);
    const interval = setInterval(async () => {
      const stored = await conversationsService.get({ conversationId }).catch(() => undefined);
      if (!stored || stored.agent_id === agentBuilderAutoAgentId) return;
      queryClient.setQueryData<Conversation>(queryKey, (current) =>
        current ? { ...current, agent_id: stored.agent_id } : current
      );
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isAutoPath, conversationId, pickedAgentId, isStreaming, queryClient, conversationsService]);

  const announcedRef = useRef<string | undefined>();
  useEffect(() => {
    if (!isAutoPath || !conversationId || !pickedAgent) return;
    if (announcedRef.current === conversationId) return;
    announcedRef.current = conversationId;
    notifications.toasts.addInfo({
      title: i18n.translate('xpack.agentBuilder.autoAgent.pickedToastTitle', {
        defaultMessage: 'Auto picked {agentName}',
        values: { agentName: pickedAgent.name },
      }),
    });
  }, [isAutoPath, conversationId, pickedAgent, notifications]);

  // Moving the page while the first run streams would drop the live stream, so wait for it.
  useEffect(() => {
    if (!isAutoPath || !conversationId || !pickedAgentId || isStreaming) return;
    application.navigateToApp(AGENTBUILDER_APP_ID, {
      path: appPaths.agent.conversations.byId({ agentId: pickedAgentId, conversationId }),
      replace: true,
    });
  }, [isAutoPath, conversationId, pickedAgentId, isStreaming, application]);

  return null;
};
