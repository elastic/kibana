/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConversationEvent,
  ConversationRoundStep,
  ThreadCreatedEvent,
} from '@kbn/agent-builder-common';
import { isThreadCreatedEvent } from '@kbn/agent-builder-common';
import { buildItems } from './to_timeline_items';
import type { AgentTurnItem } from './types';

export interface ParentReference {
  /** The parent's agent turn the thread was started at. */
  readonly turn: AgentTurnItem;
  /** The steps of the parent's turns before that one, in timeline order. */
  readonly previousSteps: ConversationRoundStep[];
}

/** Resolves the parent turn a thread was started at, or `undefined` when the parent does not record it. */
export const resolveParentReference = (
  parentEvents: ConversationEvent[] | undefined,
  threadId: string | undefined
): ParentReference | undefined => {
  if (!parentEvents?.length || !threadId) {
    return undefined;
  }

  const threadCreated = parentEvents.find(
    (event): event is ThreadCreatedEvent =>
      isThreadCreatedEvent(event) && event.data.conversation_id === threadId
  );
  const cutEventId = threadCreated?.data.cut_event_id;

  if (!cutEventId) {
    return undefined;
  }

  const parentTurns = buildItems(parentEvents).filter(
    (item): item is AgentTurnItem => item.kind === 'agentTurn'
  );
  const cutIndex = parentTurns.findIndex(({ terminal }) => terminal?.id === cutEventId);

  if (cutIndex === -1) {
    return undefined;
  }

  return {
    turn: parentTurns[cutIndex],
    previousSteps: parentTurns.slice(0, cutIndex).flatMap(({ steps }) => steps),
  };
};
