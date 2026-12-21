/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { isSharedConversation, isThread } from '@kbn/agent-builder-common';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useConversation, useAgentId } from '../../../hooks/use_conversation';
import { useConversationStream } from '../../../hooks/use_conversation_stream';
import { useAgentBuilderAgentById } from '../../../hooks/agents/use_agent_by_id';
import { useThreadSummaries } from '../../../hooks/threads/use_thread_summaries';
import { OpenThreadProvider } from '../../../context/threads/open_thread_context';
import { TimelineScreenReaderStatus } from './screen_reader_status';
import { useTimelineItems } from './use_timeline_items';
import { Timeline } from './timeline';
import { useCurrentUser } from '../../../hooks/use_current_user';
import { isMultiUserConversation } from './conversation_view';
import { ConversationViewProvider } from './conversation_view_context';
import type { AgentTurnItem } from './types';

/**
 * @todo: errors not handled yet. Probably should read the streaming context error state here
 */
const TimelineConnectorComponent: React.FC = () => {
  const { isEmbeddedContext } = useConversationContext();
  const { conversation } = useConversation();
  const agentId = useAgentId();
  const { agent } = useAgentBuilderAgentById(agentId);
  const items = useTimelineItems();
  const { currentUser } = useCurrentUser();
  const isMultiUser = useMemo(
    () => isMultiUserConversation(items, currentUser?.uid),
    [items, currentUser?.uid]
  );
  const { isResuming, isStreaming } = useConversationStream();
  const lastTurn = items.filter((item): item is AgentTurnItem => item.kind === 'agentTurn').at(-1);
  const hasThreadCreated = items.some((item) => item.kind === 'threadCreated');
  const { summariesById: threadSummaries, isLoading: isThreadSummariesLoading } =
    useThreadSummaries({
      parentConversationId: conversation?.id,
      enabled: hasThreadCreated && !isThread(conversation),
      isSharedConversation: isSharedConversation(conversation?.access_control),
    });

  return (
    <OpenThreadProvider>
      <TimelineScreenReaderStatus responseMessage={lastTurn?.response?.message} />
      <ConversationViewProvider isMultiUser={isMultiUser}>
        <Timeline
          items={items}
          agent={agent}
          parentConversationId={
            isThread(conversation) ? conversation.parent_conversation?.id : undefined
          }
          conversationAttachments={conversation?.attachments}
          isResuming={isResuming}
          isStreaming={isStreaming}
          threadSummaries={threadSummaries}
          isThreadSummariesLoading={isThreadSummariesLoading}
          isEmbeddedContext={isEmbeddedContext}
        />
      </ConversationViewProvider>
    </OpenThreadProvider>
  );
};

export const TimelineConnector = React.memo(TimelineConnectorComponent);
TimelineConnector.displayName = 'TimelineConnector';
