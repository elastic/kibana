/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { useAgentBuilderAgents } from '../../hooks/agents/use_agents';
import { useAgentId, useConversation } from '../../hooks/use_conversation';
import { useConversationId } from './use_conversation_id';

interface ChatOpenReporterProps {
  onResolved: (agentId: string, agentCount?: number) => void;
}

/**
 * Calls `onResolved` with the agent of the open chat once it is known:
 * right away for a new chat, after the fetch for a restored one.
 */
export const ChatOpenReporter = ({ onResolved }: ChatOpenReporterProps): null => {
  const agentId = useAgentId();
  const conversationId = useConversationId();
  const { isFetched } = useConversation();
  const { agents, error } = useAgentBuilderAgents();
  const isAgentResolved = !conversationId || isFetched;
  const agentCount = error ? undefined : agents.length;

  useEffect(() => {
    if (isAgentResolved && agentId) {
      onResolved(agentId, agentCount);
    }
  }, [isAgentResolved, agentId, agentCount, onResolved]);

  return null;
};
