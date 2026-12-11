/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';
import type { AgentDefinition } from '@kbn/agent-builder-common';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { useConversation, useAgentId } from '../../../hooks/use_conversation';
import { useConversationStream } from '../../../hooks/use_conversation_stream';
import { useAgentBuilderAgentById } from '../../../hooks/agents/use_agent_by_id';
import { OpenThreadProvider } from '../../../context/threads/open_thread_context';
import { TimelineScreenReaderStatus } from './screen_reader_status';
import { useTimelineItems } from './use_timeline_items';
import { Timeline } from './timeline';
import type { AgentTurnItem } from './types';

/**
 * The agents that ran turns of a conversation switched between agents, other than its current one.
 */
const useTurnAgents = (
  items: ReturnType<typeof useTimelineItems>,
  currentAgentId?: string
): Map<string, AgentDefinition> => {
  const { agentService } = useAgentBuilderServices();
  const otherAgentIds = useMemo(
    () =>
      [
        ...new Set(
          items.flatMap((item) =>
            item.kind === 'agentTurn' && item.agentId && item.agentId !== currentAgentId
              ? [item.agentId]
              : []
          )
        ),
      ].sort(),
    [items, currentAgentId]
  );
  const { data } = useQuery({
    queryKey: ['agentBuilder', 'turnAgents', ...otherAgentIds],
    queryFn: async () => {
      const agents = await Promise.all(
        otherAgentIds.map((id) => agentService.get(id).catch(() => undefined))
      );
      return new Map(
        agents.flatMap((agent): Array<[string, AgentDefinition]> =>
          agent ? [[agent.id, agent]] : []
        )
      );
    },
    enabled: otherAgentIds.length > 0,
  });
  return data ?? new Map();
};

/**
 * @todo: errors not handled yet. Probably should read the streaming context error state here
 */
const TimelineConnectorComponent: React.FC = () => {
  const { conversation } = useConversation();
  const agentId = useAgentId();
  const { agent } = useAgentBuilderAgentById(agentId);
  const items = useTimelineItems();
  const turnAgents = useTurnAgents(items, agentId);
  const { isResuming, isStreaming } = useConversationStream();
  const lastTurn = items.filter((item): item is AgentTurnItem => item.kind === 'agentTurn').at(-1);

  return (
    <OpenThreadProvider>
      <TimelineScreenReaderStatus responseMessage={lastTurn?.response?.message} />
      <Timeline
        items={items}
        agent={agent}
        turnAgents={turnAgents}
        conversationAttachments={conversation?.attachments}
        isResuming={isResuming}
        isStreaming={isStreaming}
      />
    </OpenThreadProvider>
  );
};

export const TimelineConnector = React.memo(TimelineConnectorComponent);
TimelineConnector.displayName = 'TimelineConnector';
