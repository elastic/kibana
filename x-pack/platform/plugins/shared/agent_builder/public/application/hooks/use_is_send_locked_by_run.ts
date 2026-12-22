/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { isPublicConversation } from '@kbn/agent-builder-common';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { useStreamingContext } from '../context/streaming/streaming_context';
import { findRunAskerId, isSendLockedByRun } from './run_asker';
import { useCurrentUser } from './use_current_user';
import { hasActiveRun, useConversation } from './use_conversation';

/**
 * Whether Send is off because the agent is running for someone else, or in a public conversation.
 * A run sent from this browser is the current user's. Any other, including one this browser only
 * attached to (another participant's run, or one found after a reload), is read from the events.
 */
export const useIsSendLockedByRun = (): boolean => {
  const conversationId = useConversationId();
  const { conversation } = useConversation();
  const { activeStreams } = useStreamingContext();
  const { currentUser } = useCurrentUser();
  const currentUserId = currentUser?.uid;

  const stream = conversationId ? activeStreams.get(conversationId) : undefined;
  const isSentHere = stream?.type === 'send';
  const events = conversation?.events;
  const timelineExecutionId = conversation?.active_execution?.timeline_execution_id;
  const askerIdFromEvents = useMemo(
    () => (isSentHere ? undefined : findRunAskerId(events, timelineExecutionId)),
    [isSentHere, events, timelineExecutionId]
  );

  return isSendLockedByRun({
    isRunActive: Boolean(stream) || hasActiveRun(conversation),
    isPublic: isPublicConversation(conversation?.access_control),
    askerId: isSentHere ? currentUserId : askerIdFromEvents,
    currentUserId,
  });
};
