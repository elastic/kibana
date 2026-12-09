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
  CurrentUser,
  EventActor,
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

/** Threads store no access control of their own: their parent's decides. */
export const threadAccessControlError = (conversationId: string) =>
  createBadRequestError(
    `Conversation ${conversationId} is a thread: its access control follows its parent`
  );

/** Threads store no template or metadata of their own: their parent's apply. */
export const threadMetadataError = (conversationId: string) =>
  createBadRequestError(
    `Conversation ${conversationId} is a thread: its template and metadata follow its parent`
  );

/** Threads are one level deep: a thread cannot have threads. */
export const nestedThreadError = (conversationId: string) =>
  createBadRequestError(`Conversation ${conversationId} is a thread and cannot have threads`);

/** Threads are deleted with their parent, never on their own. */
export const threadDeleteError = (conversationId: string) =>
  createBadRequestError(
    `Conversation ${conversationId} is a thread: it is deleted with its parent`
  );

/** The operations a thread does not support, whoever asks. */
export type ThreadRefusedAction =
  | 'updateAccessControl'
  | 'applyTemplate'
  | 'patchMetadata'
  | 'delete'
  | 'createThread'
  | 'listThreads';

const threadRefusals: Record<ThreadRefusedAction, (conversationId: string) => Error> = {
  updateAccessControl: threadAccessControlError,
  applyTemplate: threadMetadataError,
  patchMetadata: threadMetadataError,
  delete: threadDeleteError,
  createThread: nestedThreadError,
  listThreads: nestedThreadError,
};

/** Throws a bad request when the conversation is a thread, which does not support the action. */
export const assertThreadSupports = (
  action: ThreadRefusedAction,
  conversation: Pick<Conversation, 'id' | 'parent_conversation'>
): void => {
  if (isThread(conversation)) {
    throw threadRefusals[action](conversation.id);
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

/** A thread's own events, from `thread_started` on, without those copied from its parent. */
const ownThreadEvents = (events: ConversationEvent[]): ConversationEvent[] =>
  events.slice(Math.max(events.findIndex(isThreadStartedEvent), 0));

/**
 * A thread as its readers see it: its own history from `thread_started` on, without the events
 * copied from the parent, their rounds or the compaction summary of them.
 */
export const threadWithoutParentHistory = (
  thread: ConversationWithPermissions
): ConversationWithPermissions => {
  const events = thread.events ?? [];
  const ownEvents = ownThreadEvents(events);

  if (ownEvents.length === events.length) {
    return thread;
  }

  const ownRoundIds = new Set(eventsToRounds(ownEvents).map(({ id }) => id));
  const { compaction_summary: _compactionSummary, ...state } = thread.state ?? {};

  return {
    ...thread,
    events: ownEvents,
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
}: {
  id: string;
  source: ConversationProperties;
  user: CurrentUser;
}): Thread => ({
  id,
  user: { id: source.user_id, username: source.user_name, type: source.user_type },
  title: source.title,
  created_at: source.created_at,
  updated_at: source.updated_at,
  read: isReadBy({ source, user }),
  ...(source.status ? { status: source.status } : {}),
});

/** What a parent shows of a thread, read from the thread's own events after `thread_started`. */
export const toThreadSummary = ({
  id,
  source,
  user,
}: {
  id: string;
  source: ConversationProperties;
  user: CurrentUser;
}): Thread => {
  const ownEvents = ownThreadEvents(source.events ?? []);
  const firstMessage = ownEvents.find(isUserMessageEvent);

  return {
    ...toThread({ id, source, user }),
    ...(firstMessage ? { user_message: firstMessage } : {}),
    message_count: ownEvents.filter(isMessage).length,
    participant_count: countParticipants(ownEvents),
  };
};
