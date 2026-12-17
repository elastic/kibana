/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { isThread, isThreadStartedEvent } from '@kbn/agent-builder-common';
import type { ConversationRoundStep } from '@kbn/agent-builder-common';
import { resolveParentTurnsUpToCut } from '../components/conversations/timeline/parent_reference';
import { buildItems } from '../components/conversations/timeline/to_timeline_items';
import { useConversation } from './use_conversation';
import { useThreadParentConversation } from './threads/use_thread';

export const useStepsFromSavedTurns = (): ConversationRoundStep[] => {
  const { conversation } = useConversation();
  const savedEvents = conversation?.events;
  const cutEventId = isThread(conversation)
    ? savedEvents?.find(isThreadStartedEvent)?.data.cut_event_id
    : undefined;
  const parentConversationId =
    isThread(conversation) && cutEventId ? conversation.parent_conversation?.id : undefined;
  const { data: parentConversation } = useThreadParentConversation(parentConversationId);

  const parentEvents = parentConversation?.events;

  return useMemo(() => {
    const parentSteps = parentConversationId
      ? resolveParentTurnsUpToCut(parentEvents, cutEventId).flatMap((turn) => turn.steps)
      : [];
    const savedSteps = buildItems(savedEvents ?? []).flatMap((item) =>
      item.kind === 'agentTurn' ? item.steps : []
    );

    return [...parentSteps, ...savedSteps];
  }, [parentConversationId, parentEvents, cutEventId, savedEvents]);
};
