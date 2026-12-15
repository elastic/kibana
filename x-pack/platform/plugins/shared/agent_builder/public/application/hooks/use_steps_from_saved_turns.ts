/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { ConversationEvent, ConversationRoundStep } from '@kbn/agent-builder-common';
import { buildItems } from '../components/conversations/timeline/to_timeline_items';
import type { AgentTurnItem } from '../components/conversations/timeline/types';
import { useConversation } from './use_conversation';
import { useThreadParent } from './threads/use_thread';

const savedTurns = (events: ConversationEvent[] | undefined): AgentTurnItem[] =>
  buildItems(events ?? []).filter((item): item is AgentTurnItem => item.kind === 'agentTurn');

/**
 * The steps of every saved agent turn, in timeline order. Lets a response resolve a tool result
 * produced by an earlier turn, for example a visualization built from an earlier query.
 */
export const useStepsFromSavedTurns = (): ConversationRoundStep[] => {
  const { conversation } = useConversation();
  const threadParent = useThreadParent();
  const savedEvents = conversation?.events;
  const parentEvents = threadParent?.conversation?.events;

  const threadTurns = useMemo(() => savedTurns(savedEvents), [savedEvents]);
  const parentReferenceExecutionId = threadTurns.find(
    (turn) => turn.isParentReference
  )?.executionId;

  const parentSteps = useMemo(() => {
    if (!parentEvents?.length || !parentReferenceExecutionId) {
      return [];
    }
    const parentTurns = savedTurns(parentEvents);
    const cutIndex = parentTurns.findIndex(
      (turn) => turn.executionId === parentReferenceExecutionId
    );
    if (cutIndex <= 0) {
      return [];
    }
    return parentTurns.slice(0, cutIndex).flatMap((turn) => turn.steps);
  }, [parentEvents, parentReferenceExecutionId]);

  return useMemo(
    () => [...parentSteps, ...threadTurns.flatMap((turn) => turn.steps)],
    [parentSteps, threadTurns]
  );
};
