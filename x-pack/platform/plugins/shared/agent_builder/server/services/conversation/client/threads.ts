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
  ConversationWithPermissions,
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
  threadCutAt,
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
  // Messages a run started from. An attachment event also points at its message, but starts nothing.
  const runTriggerIds = new Set(
    events.flatMap((event) =>
      event.execution_id && event.trigger_event_id ? [event.trigger_event_id] : []
    )
  );

  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];

    if (isExecutionTerminalEvent(event)) {
      return index + 1;
    }

    // No run owns it, started from it or received it as a steer.
    const isMessageOutsideRuns =
      !event.execution_id &&
      !runTriggerIds.has(event.id) &&
      isMessageEvent(event) &&
      !isSteerMessageEvent(event);

    if (isMessageOutsideRuns) {
      // Its attachment events are stored right after it, pointing back to it.
      let end = index + 1;
      while (events[end]?.trigger_event_id === event.id) {
        end++;
      }

      return end;
    }
  }

  return 0;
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
 * event or trailing message outside runs, leaving out a round paused on a prompt. With an id: see
 * `threadCutAt`; an id a thread cannot start at is a bad request.
 */
export const cutIndexForThread = (events: ConversationEvent[], cutEventId?: string): number => {
  if (cutEventId === undefined) {
    const cut = defaultCutIndex(events);
    const pause = pendingPromptRequest(events.slice(0, cut));

    return pause ? pausedRoundStart(events, pause) : cut;
  }

  const cut = threadCutAt(events, cutEventId);

  if (cut === undefined) {
    throw createBadRequestError(`Starting a thread at event ${cutEventId} is not supported`);
  }

  return cut;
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

  // Built from the copied events, so a round never carries steps past the cut.
  const rounds = eventsToRounds(events);
  const copiedRoundIds = new Set(rounds.map(({ id }) => id));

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

/**
 * A thread as its readers see it: its own history from `thread_started` on, without the events
 * copied from the parent, their rounds or the compaction summary of them.
 */
export const threadWithoutParentHistory = (
  thread: ConversationWithPermissions
): ConversationWithPermissions => {
  const events = thread.events ?? [];
  const start = events.findIndex(isThreadStartedEvent);

  if (start <= 0) {
    return thread;
  }

  const ownEvents = events.slice(start);
  const ownRoundIds = new Set(eventsToRounds(ownEvents).map(({ id }) => id));
  const { compaction_summary: _compactionSummary, ...state } = thread.state ?? {};

  return {
    ...thread,
    events: ownEvents,
    rounds: thread.rounds.filter(({ id }) => ownRoundIds.has(id)),
    ...(thread.state ? { state } : {}),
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
