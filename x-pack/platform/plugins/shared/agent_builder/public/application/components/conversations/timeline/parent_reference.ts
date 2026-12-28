/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationEvent } from '@kbn/agent-builder-common';
import { buildItems } from './to_timeline_items';
import type { AgentTurnItem } from './types';

/**
 * Resolves the parent conversation's agent turns up to and including a thread's cut turn.
 *
 * @param parentEvents - Saved events from the parent conversation.
 * @param cutEventId - Terminal event id of the parent turn the thread started from.
 * @returns Parent turns up to the cut, or an empty array when the cut cannot be resolved.
 */
export const resolveParentTurnsUpToCut = (
  parentEvents: ConversationEvent[] | undefined,
  cutEventId: string | undefined
): AgentTurnItem[] => {
  if (!parentEvents?.length || !cutEventId) {
    return [];
  }

  const cutEventIndex = parentEvents.findIndex((event) => event.id === cutEventId);
  if (cutEventIndex === -1) {
    return [];
  }

  const parentTurns = buildItems(parentEvents.slice(0, cutEventIndex + 1)).filter(
    (item): item is AgentTurnItem => item.kind === 'agentTurn'
  );
  const cutIndex = parentTurns.findIndex((turn) => turn.terminal?.id === cutEventId);
  return cutIndex === -1 ? [] : parentTurns.slice(0, cutIndex + 1);
};

/**
 * Resolves the parent conversation's cut turn for a thread.
 *
 * @param parentEvents - Saved events from the parent conversation.
 * @param cutEventId - Terminal event id of the parent turn the thread started from.
 * @returns The parent reference turn, or `undefined` when the cut event cannot be resolved from
 * the parent events.
 */
export const resolveParentReference = (
  parentEvents: ConversationEvent[] | undefined,
  cutEventId: string | undefined
): AgentTurnItem | undefined => resolveParentTurnsUpToCut(parentEvents, cutEventId).at(-1);
