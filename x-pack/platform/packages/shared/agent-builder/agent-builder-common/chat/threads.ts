/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TimelineEventType,
  isExecutionTerminalEvent,
  isSteerMessageEvent,
  pendingPromptRequest,
} from './timeline_events';
import type { ConversationEvent } from './timeline_events';

/** A thread never starts paused: no cut whose copy ends in a prompt nobody answered. */
const unlessPaused = (events: ReadonlyArray<ConversationEvent>, cut: number): number | undefined =>
  pendingPromptRequest(events.slice(0, cut)) ? undefined : cut;

/**
 * How many events a thread starting at `eventId` copies: it cuts just before a user message, or
 * just after the end of a run (completed, failed or aborted). Undefined when a thread cannot start
 * there: a steer sent into a running round, a cut that would copy a round paused on a prompt, any
 * other event or an unknown id.
 */
export const threadCutAt = (
  events: ReadonlyArray<ConversationEvent>,
  eventId: string
): number | undefined => {
  const index = events.findIndex((event) => event.id === eventId);
  const event = events[index];

  if (!event || isSteerMessageEvent(event)) {
    return undefined;
  }

  if (event.type === TimelineEventType.userMessage) {
    return unlessPaused(events, index);
  }

  if (isExecutionTerminalEvent(event)) {
    return unlessPaused(events, index + 1);
  }

  return undefined;
};

/** Whether a thread can start at this event, for showing the thread action on it. */
export const canStartThreadAt = (
  events: ReadonlyArray<ConversationEvent>,
  eventId: string
): boolean => threadCutAt(events, eventId) !== undefined;
