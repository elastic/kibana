/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type {
  CompactionSummary,
  Conversation,
  ConversationEvent,
  ConversationRound,
  ConversationWithPermissions,
  ConversationWithoutRounds,
  CurrentUser,
  EventActor,
  PromptResponseEvent,
  Thread,
  ThreadCreatedEvent,
  ThreadCreatedEventData,
  ThreadStartedEvent,
} from '@kbn/agent-builder-common';
import {
  ConversationParentRelation,
  TimelineEventType,
  canStartThreadAt,
  createBadRequestError,
  isExecutionTerminatedEvent,
  isThread,
  isThreadStartedEvent,
  isUserMessageEvent,
} from '@kbn/agent-builder-common';
import { withThreadPermissions } from './converters';
import { eventsToRounds } from './events_to_rounds';
import type { ConversationProperties } from './storage';
import { isReadBy } from './read_by';

/** When and by whom a thread event was written. */
export interface ThreadEventEnvelope {
  created_at: string;
  actor: EventActor;
}

/** The event that starts a thread's own history, after the events copied from its parent. */
export const threadStartedEvent = (
  threadId: string,
  envelope: ThreadEventEnvelope
): ThreadStartedEvent => ({
  id: `thread_started::${threadId}`,
  type: TimelineEventType.threadStarted,
  data: {},
  ...envelope,
});

/** The event that records a thread on its parent, one per thread. */
export const threadCreatedEvent = (
  data: ThreadCreatedEventData,
  envelope: ThreadEventEnvelope
): ThreadCreatedEvent => ({
  id: `thread_created::${data.conversation_id}`,
  type: TimelineEventType.threadCreated,
  data,
  ...envelope,
});

/** Refuses an operation a thread does not support. */
export const assertIsNotThread = (conversation: ConversationWithoutRounds): void => {
  if (isThread(conversation)) {
    throw createBadRequestError(
      `Conversation ${conversation.id} is a thread: this operation is not supported on threads`
    );
  }
};

/** The most threads a parent lists, and so the most it can have. */
export const THREADS_PER_PARENT_MAX = 100;

/** How many of its threads a conversation list row carries: the newest ones, newest first. */
export const THREADS_PER_LIST_ROW_MAX = 5;

/** Matches the threads of parent conversations the caller has already checked access to. */
export const buildThreadsOfParentConversationsFilter = (
  parentConversationIds: string[]
): QueryDslQueryContainer[] => [
  { terms: { 'parent_conversation.id': parentConversationIds } },
  { term: { 'parent_conversation.relation': ConversationParentRelation.thread } },
];

/** Matches every conversation except threads. */
export const excludeThreadsFilter: QueryDslQueryContainer = {
  bool: {
    must_not: [{ term: { 'parent_conversation.relation': ConversationParentRelation.thread } }],
  },
};

/** A parent lists at most `THREADS_PER_PARENT_MAX` threads, so it cannot have more. */
export const threadLimitError = (conversationId: string) =>
  createBadRequestError(
    `Conversation ${conversationId} already has ${THREADS_PER_PARENT_MAX} threads`
  );

export interface ThreadCopy {
  events: ConversationEvent[];
  rounds: ConversationRound[];
  compactionSummary?: CompactionSummary;
  /** The last copied event, absent when nothing was copied. */
  cutEventId?: string;
}

/**
 * The number of parent events a thread copies: everything up to and including the event it
 * starts at, or the last event a thread can start at when none is given.
 */
export const cutIndexForThread = (events: ConversationEvent[], cutEventId?: string): number => {
  if (cutEventId === undefined) {
    return events.findLastIndex(canStartThreadAt) + 1;
  }

  const index = events.findIndex(({ id }) => id === cutEventId);

  if (index === -1 || !canStartThreadAt(events[index])) {
    throw createBadRequestError(`Starting a thread at event ${cutEventId} is not supported`);
  }

  return index + 1;
};

/** Whether the summary covers only copied history: its cursor is in the copy. A legacy summary without one is dropped. */
const summaryFitsCopy = (
  summary: CompactionSummary,
  events: ConversationEvent[],
  rounds: ConversationRound[]
): boolean => {
  const cursor = summary.summarized_up_to;

  if (!cursor) {
    return false;
  }

  return 'event_id' in cursor
    ? events.some(({ id }) => id === cursor.event_id)
    : rounds.some(({ id }) => id === cursor.round_id);
};

/** The part of the parent a thread starts with: its events up to the cut, their rounds and, when it fits, its compaction summary. */
export const copyForThread = (parent: Conversation, cutEventId?: string): ThreadCopy => {
  const parentEvents = parent.events ?? [];
  const events = parentEvents.slice(0, cutIndexForThread(parentEvents, cutEventId));

  // Built from the copied events, so a round never carries steps past the cut.
  const rounds = eventsToRounds(events);

  const summary = parent.state?.compaction_summary;
  const keepSummary = summary !== undefined && summaryFitsCopy(summary, events, rounds);

  return {
    events,
    rounds,
    ...(keepSummary ? { compactionSummary: summary } : {}),
    ...(events.length > 0 ? { cutEventId: events[events.length - 1].id } : {}),
  };
};

const EXECUTION_LIFECYCLE_EVENT_TYPES: ReadonlySet<string> = new Set([
  TimelineEventType.executionStarted,
  TimelineEventType.executionStep,
  TimelineEventType.executionTerminated,
  TimelineEventType.executionFailed,
  TimelineEventType.executionAborted,
]);

const isPromptResponseEvent = (event: ConversationEvent): event is PromptResponseEvent =>
  event.type === TimelineEventType.promptResponse;

const cutTurnEvents = (copiedEvents: ConversationEvent[]): ConversationEvent[] => {
  const cutEvent = copiedEvents.at(-1);

  if (!cutEvent || !canStartThreadAt(cutEvent) || !cutEvent.execution_id) {
    return [];
  }

  const byId = new Map(copiedEvents.map((event) => [event.id, event]));
  const executionIds = new Set<string>([cutEvent.execution_id]);
  const promptResponseIds = new Set<string>();

  let currentExecutionId: string | undefined = cutEvent.execution_id;

  while (currentExecutionId) {
    const triggerEventId = copiedEvents.find(
      (event) => event.execution_id === currentExecutionId && event.trigger_event_id !== undefined
    )?.trigger_event_id;
    const trigger = triggerEventId ? byId.get(triggerEventId) : undefined;

    if (!trigger || !isPromptResponseEvent(trigger)) {
      break;
    }

    promptResponseIds.add(trigger.id);
    const previousExecutionId = byId.get(trigger.data.prompt_requested_event_id)?.execution_id;

    if (!previousExecutionId || executionIds.has(previousExecutionId)) {
      break;
    }

    executionIds.add(previousExecutionId);
    currentExecutionId = previousExecutionId;
  }

  return copiedEvents.filter(
    (event) =>
      promptResponseIds.has(event.id) ||
      (EXECUTION_LIFECYCLE_EVENT_TYPES.has(event.type) &&
        event.execution_id !== undefined &&
        executionIds.has(event.execution_id))
  );
};

/** A thread's own events, from `thread_started` on, without those copied from its parent. */
const ownThreadEvents = (events: ConversationEvent[]): ConversationEvent[] =>
  events.slice(Math.max(events.findIndex(isThreadStartedEvent), 0));

/**
 * A thread as its readers see it: the cut agent turn from its parent before `thread_started`,
 * followed by its own history from `thread_started` on, without earlier parent events, parent
 * rounds or the compaction summary of them.
 */
export const threadWithoutParentHistory = (
  thread: ConversationWithPermissions
): ConversationWithPermissions => {
  const events = thread.events ?? [];
  const threadStartedIndex = events.findIndex(isThreadStartedEvent);

  if (threadStartedIndex <= 0) {
    return thread;
  }

  const copiedEvents = events.slice(0, threadStartedIndex);
  const ownEvents = events.slice(threadStartedIndex);
  const ownRoundIds = new Set(eventsToRounds(ownEvents).map(({ id }) => id));
  const { compaction_summary: _compactionSummary, ...state } = thread.state ?? {};

  return {
    ...thread,
    events: [...cutTurnEvents(copiedEvents), ...ownEvents],
    rounds: thread.rounds.filter(({ id }) => ownRoundIds.has(id)),
    ...(thread.state ? { state } : {}),
  };
};

/** `_source` allowlist of a thread summary: no step data, only what the first message and the count need. */
export const THREAD_SOURCE_FIELDS = [
  'title',
  'created_at',
  'updated_at',
  'status',
  'read_by',
  'user_id',
  'user_name',
  'user_type',
];

export const THREAD_SUMMARY_SOURCE_FIELDS = [
  ...THREAD_SOURCE_FIELDS,
  'events.id',
  'events.type',
  'events.created_at',
  'events.actor',
  'events.data.message',
  'events.data.outcome.type',
];

const isMessage = (event: ConversationEvent): boolean =>
  isUserMessageEvent(event) ||
  (isExecutionTerminatedEvent(event) && event.data.outcome.type === 'responded');

/** The number of distinct users who wrote a message among the given events. */
const countParticipants = (events: ConversationEvent[]): number =>
  new Set(
    events.filter(({ type }) => type === TimelineEventType.userMessage).map(({ actor }) => actor.id)
  ).size;

export const toThread = ({
  id,
  source,
  user,
  parent,
}: {
  id: string;
  source: ConversationProperties;
  user: CurrentUser;
  parent: ConversationWithoutRounds;
}): Thread =>
  withThreadPermissions({
    conversation: {
      id,
      user: { id: source.user_id, username: source.user_name, type: source.user_type },
      title: source.title,
      created_at: source.created_at,
      updated_at: source.updated_at,
      read: isReadBy({ source, user }),
      ...(source.status ? { status: source.status } : {}),
    },
    parent,
    user,
  });

/** What a parent shows of a thread, read from the thread's own events after `thread_started`. */
export const toThreadSummary = ({
  id,
  source,
  user,
  parent,
}: {
  id: string;
  source: ConversationProperties;
  user: CurrentUser;
  parent: ConversationWithoutRounds;
}): Thread => {
  const ownEvents = ownThreadEvents(source.events ?? []);
  const firstMessage = ownEvents.find(isUserMessageEvent);

  return {
    ...toThread({ id, source, user, parent }),
    ...(firstMessage ? { user_message: firstMessage } : {}),
    message_count: ownEvents.filter(isMessage).length,
    participant_count: countParticipants(ownEvents),
  };
};
