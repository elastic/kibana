/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type {
  CompactionSummary,
  Conversation,
  ConversationEvent,
  ConversationRound,
  EventActor,
  ExecutionTerminatedEvent,
  ThreadCreatedEvent,
  ThreadCreatedEventData,
  ThreadStartedEvent,
} from '@kbn/agent-builder-common';
import {
  TimelineEventType,
  createBadRequestError,
  isExecutionTerminalEvent,
  isMessageEvent,
  isSteerMessageEvent,
  isThreadStartedEvent,
  isTimelineEvent,
  parseExecutionId,
  pendingPromptRequest,
} from '@kbn/agent-builder-common';
import {
  coveredRoundIds,
  legacyEligibleRoundIds,
} from '../../execution/run_agent/utils/compaction_coverage';
import { eventsToRounds } from './events_to_rounds';

export interface ThreadCopy {
  events: ConversationEvent[];
  rounds: ConversationRound[];
  compactionSummary?: CompactionSummary;
  /** The last copied event, absent when nothing was copied. */
  cutEventId?: string;
}

const roundIdOf = (executionId: string): string =>
  parseExecutionId(executionId)?.roundId ?? executionId;

const defaultCutIndex = (events: ConversationEvent[]): number => {
  const triggerIds = new Set(
    events.flatMap((event) => (event.trigger_event_id ? [event.trigger_event_id] : []))
  );

  let cut = 0;
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    // No run owns it, started from it or received it as a steer.
    const isMessageOutsideRuns =
      !event.execution_id &&
      !triggerIds.has(event.id) &&
      isMessageEvent(event) &&
      !isSteerMessageEvent(event);

    if (isExecutionTerminalEvent(event) || isMessageOutsideRuns) {
      cut = index + 1;
      break;
    }
  }

  return cut;
};

const pausedRoundStart = (events: ConversationEvent[], pause: ExecutionTerminatedEvent): number => {
  const roundId = roundIdOf(pause.execution_id ?? pause.id);

  return events.findIndex(
    (event) =>
      event.id === pause.trigger_event_id ||
      (event.execution_id !== undefined && roundIdOf(event.execution_id) === roundId)
  );
};

/**
 * The number of parent events a thread copies. Without an id: everything up to the last terminal
 * event or trailing standalone message, leaving out a round paused on a prompt. A `user_message`
 * id cuts just before it, unless it is a steer sent during a run; the end of a run (terminated,
 * failed or aborted) just after it, unless that round is paused on a prompt. Any other id is a bad
 * request.
 */
export const cutIndexForThread = (events: ConversationEvent[], cutEventId?: string): number => {
  if (cutEventId === undefined) {
    const cut = defaultCutIndex(events);
    const pause = pendingPromptRequest(events.slice(0, cut));

    return pause ? pausedRoundStart(events, pause) : cut;
  }

  const index = events.findIndex((event) => event.id === cutEventId);
  const event = events[index];

  if (event && isSteerMessageEvent(event)) {
    throw createBadRequestError(
      `Event ${cutEventId} was sent during a run, so a thread cannot start before it`
    );
  }

  if (event?.type === TimelineEventType.userMessage) {
    return index;
  }

  if (event && isExecutionTerminalEvent(event)) {
    if (pendingPromptRequest(events.slice(0, index + 1))) {
      throw createBadRequestError('Cannot start a thread at a round paused on a prompt');
    }

    return index + 1;
  }

  throw createBadRequestError(
    `Event ${cutEventId} is not a user message or the end of a run of this conversation`
  );
};

const summaryFitsCopy = ({
  summary,
  parent,
  copiedEventIds,
  copiedRoundIds,
}: {
  summary: CompactionSummary;
  parent: Conversation;
  copiedEventIds: ReadonlySet<string>;
  copiedRoundIds: ReadonlySet<string>;
}): boolean => {
  const covered = coveredRoundIds({
    summary,
    rounds: parent.rounds,
    legacyEligibleIds: legacyEligibleRoundIds((parent.events ?? []).filter(isTimelineEvent)),
  });

  if (![...covered].every((roundId) => copiedRoundIds.has(roundId))) {
    return false;
  }

  const cursor = summary.summarized_up_to;

  if (!cursor) {
    return true;
  }

  return 'event_id' in cursor
    ? copiedEventIds.has(cursor.event_id)
    : copiedRoundIds.has(cursor.round_id);
};

/** The part of the parent a thread starts with: its events up to the cut, their rounds and, when it fits, its compaction summary. */
export const copyForThread = (parent: Conversation, cutEventId?: string): ThreadCopy => {
  const parentEvents = parent.events ?? [];
  const events = parentEvents.slice(0, cutIndexForThread(parentEvents, cutEventId));

  const copiedRoundIds = new Set(eventsToRounds(events).map(({ id }) => id));
  const rounds = parent.rounds.filter(({ id }) => copiedRoundIds.has(id));

  const summary = parent.state?.compaction_summary;
  const keepSummary =
    summary !== undefined &&
    summaryFitsCopy({
      summary,
      parent,
      copiedEventIds: new Set(events.map(({ id }) => id)),
      copiedRoundIds,
    });

  return {
    events,
    rounds,
    ...(keepSummary ? { compactionSummary: summary } : {}),
    ...(events.length > 0 ? { cutEventId: events[events.length - 1].id } : {}),
  };
};

/** A thread as its readers see it: its own history from `thread_started` on, without the copied parent events. */
export const threadWithoutParentHistory = <T extends Pick<Conversation, 'events' | 'rounds'>>(
  thread: T
): T => {
  const events = thread.events ?? [];
  const start = events.findIndex(isThreadStartedEvent);

  if (start <= 0) {
    return thread;
  }

  const ownEvents = events.slice(start);
  const ownRoundIds = new Set(eventsToRounds(ownEvents).map(({ id }) => id));

  return {
    ...thread,
    events: ownEvents,
    rounds: thread.rounds.filter(({ id }) => ownRoundIds.has(id)),
  };
};

/** When and by whom a thread event was written. */
export interface ThreadEventEnvelope {
  created_at: string;
  actor: EventActor;
}

/** The event that starts a thread's own history, after the events copied from its parent. */
export const threadStartedEvent = (envelope: ThreadEventEnvelope): ThreadStartedEvent => ({
  id: uuidv4(),
  type: TimelineEventType.threadStarted,
  data: {},
  ...envelope,
});

/** The event that records a thread on its parent, one per thread. */
export const threadCreatedEvent = (
  data: ThreadCreatedEventData,
  envelope: ThreadEventEnvelope
): ThreadCreatedEvent => ({
  id: `thread_created-${data.conversation_id}`,
  type: TimelineEventType.threadCreated,
  data,
  ...envelope,
});

/** Threads store no access control of their own: their parent's decides. */
export const threadAccessControlError = (conversationId: string) =>
  createBadRequestError(
    `Conversation ${conversationId} is a thread: its access control follows its parent`
  );
