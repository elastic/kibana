/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { isPublicConversation } from '@kbn/agent-builder-common';
import { findRunAskerId, isSendLockedByRun } from './run_asker';
import { useCurrentUser } from './use_current_user';
import { hasActiveRun, useConversation } from './use_conversation';
import { useConversationStream } from './use_conversation_stream';

/**
 * Whether Send is off because the agent is running for someone else, or in a public conversation.
 * A run this browser started is always the current user's; for any other the asker comes from the
 * conversation's events.
 */
export const useIsSendLockedByRun = (): boolean => {
  const { conversation } = useConversation();
  const { isResponseLoading } = useConversationStream();
  const { currentUser } = useCurrentUser();
  const currentUserId = currentUser?.uid;

  const events = conversation?.events;
  const timelineExecutionId = conversation?.active_execution?.timeline_execution_id;
  // Reading the events is only needed for a run another browser started, and not on every render.
  const askerIdFromEvents = useMemo(
    () => (isResponseLoading ? undefined : findRunAskerId(events, timelineExecutionId)),
    [isResponseLoading, events, timelineExecutionId]
  );
  const askerId = isResponseLoading ? currentUserId : askerIdFromEvents;

  return isSendLockedByRun({
    isRunActive: isResponseLoading || hasActiveRun(conversation),
    isPublic: isPublicConversation(conversation?.access_control),
    askerId,
    currentUserId,
  });
};
