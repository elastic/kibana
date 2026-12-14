/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import { agentBuilderAutoAgentId } from '@kbn/agent-builder-common';
import { AGENTBUILDER_APP_ID } from '../../../../common/features';
import { useConversation } from '../../hooks/use_conversation';
import { useAgentBuilderAgentById } from '../../hooks/agents/use_agent_by_id';
import { useIsCurrentConversationStreaming } from '../../hooks/use_is_current_conversation_streaming';
import { useKibana } from '../../hooks/use_kibana';
import { queryKeys } from '../../query_keys';
import { appPaths } from '../../utils/app_paths';
import { useConversationId } from './use_conversation_id';

const POLL_INTERVAL_MS = 1500;

/**
 * A conversation started with the "Auto" agent is moved to the agent picked for its first
 * message when that message is sent. This reloads the conversation until it shows the picked
 * agent, then moves the page to that agent and says which one was picked.
 */
export const AutoAgentRedirect = ({ agentIdFromPath }: { agentIdFromPath?: string }): null => {
  const conversationId = useConversationId();
  const { conversation } = useConversation();
  const isStreaming = useIsCurrentConversationStreaming();
  const queryClient = useQueryClient();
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
  const announcedRef = useRef<string | undefined>();

  // The pick is stored when the run starts, which the open conversation does not reload by itself.
  useEffect(() => {
    if (!isAutoPath || !conversationId || pickedAgentId || !isStreaming) return;
    const interval = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.byId(conversationId) });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isAutoPath, conversationId, pickedAgentId, isStreaming, queryClient]);

  useEffect(() => {
    if (!isAutoPath || !conversationId || !pickedAgentId || !pickedAgent) return;
    if (announcedRef.current === conversationId) return;
    announcedRef.current = conversationId;
    notifications.toasts.addInfo({
      title: i18n.translate('xpack.agentBuilder.autoAgent.pickedToastTitle', {
        defaultMessage: 'Auto picked {agentName}',
        values: { agentName: pickedAgent.name },
      }),
    });
    application.navigateToApp(AGENTBUILDER_APP_ID, {
      path: appPaths.agent.conversations.byId({ agentId: pickedAgentId, conversationId }),
      replace: true,
    });
  }, [isAutoPath, conversationId, pickedAgentId, pickedAgent, application, notifications]);

  return null;
};
