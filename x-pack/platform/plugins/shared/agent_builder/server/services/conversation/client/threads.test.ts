/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentAddedEvent,
  CompactionSummary,
  Conversation,
  ConversationWithPermissions,
  ConversationWithoutRounds,
  CurrentUser,
  TimelineEvent,
} from '@kbn/agent-builder-common';
import {
  ConversationRoundStatus,
  EventActorType,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import {
  activityEventFixture,
  attachmentEventFixture,
  completedRoundTimeline,
  eventsNativeConversation,
  abortedExec0Timeline,
  failedExec0Timeline,
  pausedAndResumedRoundTimeline,
  pausedRoundTimeline,
  userMessageEvent,
} from '../../../test_utils/timeline';
import { eventsToRounds } from './events_to_rounds';
import type { ConversationProperties } from './storage';
import {
  copyForThread,
  cutIndexForThread,
  threadStartedEvent,
  toThread,
  toThreadSummary,
  threadWithoutParentHistory,
} from './threads';

const terminalOf = (events: TimelineEvent[], roundId: string) => {
  const terminal = events.find(
    (event) =>
      event.type === TimelineEventType.executionTerminated && event.id.startsWith(`${roundId}::`)
  );

  if (!terminal) {
    throw new Error(`no terminal for ${roundId}`);
  }

  return terminal;
};

const conversationOf = (events: TimelineEvent[], summary?: CompactionSummary): Conversation => ({
  ...eventsNativeConversation(events),
  rounds: eventsToRounds(events),
  ...(summary ? { state: { compaction_summary: summary } } : {}),
});

const summaryOf = (overrides: Partial<CompactionSummary>): CompactionSummary => ({
  summarized_round_count: 1,
  created_at: '2026-01-01T00:00:00.000Z',
  token_count: 10,
  structured_data: {} as CompactionSummary['structured_data'],
  ...overrides,
});

const twoRounds = [...completedRoundTimeline('r1'), ...completedRoundTimeline('r2')];

describe('cutIndexForThread', () => {
  it('copies nothing from an empty parent', () => {
    expect(cutIndexForThread([])).toBe(0);
  });

  it('cuts after the last terminal event by default', () => {
    const events = [
      ...twoRounds,
      activityEventFixture({ id: 'activity-1', created_at: '2026-01-01T00:00:00.000Z' }),
    ];

    expect(cutIndexForThread(events)).toBe(twoRounds.length);
  });

  it('leaves trailing messages without an answer out of the default cut', () => {
    const message = { ...userMessageEvent('no-run'), id: 'no-run-message' };
    const attachment: AttachmentAddedEvent = {
      id: 'attachment-added',
      type: TimelineEventType.attachmentAdded,
      created_at: '2026-01-01T00:00:00.000Z',
      actor: { type: EventActorType.user, id: 'user-1' },
      trigger_event_id: message.id,
      data: {
        attachment_id: 'att-1',
        attachment_type: 'text',
        current_version: 1,
        render_inline: false,
        source: 'chat_input',
      },
    };

    expect(cutIndexForThread([...twoRounds, message, attachment])).toBe(twoRounds.length);
  });

  it('leaves a running round out by default, even after a steer sent into it', () => {
    const running = completedRoundTimeline('r2').filter(
      (event) => event.type !== TimelineEventType.executionTerminated
    );
    const steer = {
      ...userMessageEvent('steer'),
      id: 'steer-message',
      data: { message: 'focus on errors', steer: { execution_id: 'r2::execution' } },
    } as TimelineEvent;
    const r1 = completedRoundTimeline('r1');

    expect(cutIndexForThread([...r1, ...running, steer])).toBe(r1.length);
  });

  it('cuts a failed round in by default', () => {
    const events = [...completedRoundTimeline('r1'), ...failedExec0Timeline('r2')];

    expect(cutIndexForThread(events)).toBe(events.length);
  });

  it.each([
    ['aborted', abortedExec0Timeline('r2')],
    ['paused', pausedRoundTimeline('r2')],
  ])('leaves a %s round out of the default cut', (_, round) => {
    const r1 = completedRoundTimeline('r1');

    expect(cutIndexForThread([...r1, ...round])).toBe(r1.length);
  });

  it('cuts just after an agent response', () => {
    const terminal = terminalOf(twoRounds, 'r1');

    expect(cutIndexForThread(twoRounds, terminal.id)).toBe(twoRounds.indexOf(terminal) + 1);
  });

  it('cuts just after a failed run', () => {
    const failed = failedExec0Timeline('r2');
    const events = [...completedRoundTimeline('r1'), ...failed, ...completedRoundTimeline('r3')];
    const end = failed[failed.length - 1];

    expect(cutIndexForThread(events, end.id)).toBe(events.indexOf(end) + 1);
  });

  it.each([
    ['aborted', abortedExec0Timeline('r2')],
    ['paused', pausedRoundTimeline('r2')],
  ])('refuses a cut at the end of a %s round', (_, round) => {
    const events = [...completedRoundTimeline('r1'), ...round];

    expect(() => cutIndexForThread(events, round[round.length - 1].id)).toThrow(/is not supported/);
  });

  it('refuses a cut at a user message, any other event or an unknown id', () => {
    const started = twoRounds.find((event) => event.type === TimelineEventType.executionStarted);

    expect(() => cutIndexForThread(twoRounds, 'r2::user_message')).toThrow(/is not supported/);
    expect(() => cutIndexForThread(twoRounds, started?.id)).toThrow(/is not supported/);
    expect(() => cutIndexForThread(twoRounds, 'missing')).toThrow(/is not supported/);
  });
});

describe('copyForThread', () => {
  it('copies events up to the cut unchanged, with their rounds', () => {
    const copy = copyForThread(conversationOf(twoRounds), 'r1::execution_terminated');

    expect(copy.events).toEqual(completedRoundTimeline('r1'));
    expect(copy.rounds.map(({ id }) => id)).toEqual(['r1']);
    expect(copy.cutEventId).toBe(terminalOf(twoRounds, 'r1').id);
  });

  it('builds the rounds from the copied events, not from the stored rounds of the parent', () => {
    const parent = conversationOf(twoRounds);
    const stale = {
      ...parent,
      rounds: parent.rounds.map((round) => ({
        ...round,
        response: { message: 'written after the cut' },
      })),
    };

    const copy = copyForThread(stale, 'r1::execution_terminated');

    expect(copy.rounds).toEqual(eventsToRounds(completedRoundTimeline('r1')));
  });

  it('copies nothing from a parent without events', () => {
    expect(copyForThread(conversationOf([]))).toEqual({ events: [], rounds: [] });
  });

  it('keeps the compaction summary when its cursor is copied', () => {
    const summary = summaryOf({
      covered_round_ids: ['r1'],
      summarized_up_to: { event_id: terminalOf(twoRounds, 'r1').id },
    });

    const copy = copyForThread(conversationOf(twoRounds, summary), 'r1::execution_terminated');

    expect(copy.compactionSummary).toBe(summary);
  });

  it('drops the compaction summary when its cursor is past the cut', () => {
    const summary = summaryOf({
      summarized_round_count: 2,
      covered_round_ids: ['r1', 'r2'],
      summarized_up_to: { event_id: terminalOf(twoRounds, 'r2').id },
    });

    const copy = copyForThread(conversationOf(twoRounds, summary), 'r1::execution_terminated');

    expect(copy.compactionSummary).toBeUndefined();
  });

  it('drops a legacy compaction summary without a cursor', () => {
    const summary = summaryOf({ covered_round_ids: ['r1'] });

    const copy = copyForThread(conversationOf(twoRounds, summary), 'r1::execution_terminated');

    expect(copy.compactionSummary).toBeUndefined();
  });
});

describe('threadWithoutParentHistory', () => {
  const withPermissions = (conversation: Conversation): ConversationWithPermissions => ({
    ...conversation,
    permissions: { rename: true, delete: true, update_access_control: false, feedback: false },
  });

  const threadStarted = {
    id: 'thread-started',
    type: TimelineEventType.threadStarted,
    created_at: '2026-01-01T00:02:00.000Z',
    actor: { type: EventActorType.user, id: 'u1', username: 'user1' },
    data: {},
  } as TimelineEvent;

  const executionEventsOf = (roundEvents: TimelineEvent[]) =>
    roundEvents.filter((event) => event.type !== TimelineEventType.userMessage);

  it('keeps only the cut turn execution events before thread_started and drops earlier parent history and rounds', () => {
    const events = [
      ...completedRoundTimeline('r1'),
      ...completedRoundTimeline('r2'),
      threadStarted,
      ...completedRoundTimeline('r3'),
    ];

    const thread = threadWithoutParentHistory(withPermissions(conversationOf(events)));

    expect(thread.events).toEqual([
      ...executionEventsOf(completedRoundTimeline('r2')),
      threadStarted,
      ...completedRoundTimeline('r3'),
    ]);
    expect(thread.rounds.map(({ id }) => id)).toEqual(['r3']);
  });

  it('keeps the full execution chain of a paused-and-resumed cut turn without its user message', () => {
    const resumed = pausedAndResumedRoundTimeline();
    const events = [...resumed, threadStarted, ...completedRoundTimeline('r2')];

    const thread = threadWithoutParentHistory(withPermissions(conversationOf(events)));

    expect(thread.events).toEqual([
      ...executionEventsOf(resumed),
      threadStarted,
      ...completedRoundTimeline('r2'),
    ]);
    expect(thread.rounds.map(({ id }) => id)).toEqual(['r2']);
  });

  it('keeps a failed cut turn before thread_started without its user message', () => {
    const failed = failedExec0Timeline('r2');
    const events = [...completedRoundTimeline('r1'), ...failed, threadStarted];

    const thread = threadWithoutParentHistory(withPermissions(conversationOf(events)));

    expect(thread.events).toEqual([...executionEventsOf(failed), threadStarted]);
    expect(thread.rounds).toEqual([]);
  });

  it('drops non-execution events tied to the cut turn such as attachments and activity events', () => {
    const cutRound = completedRoundTimeline('r1');
    const [cutUserMessage, cutStarted, cutTerminated] = cutRound;
    const attachment = attachmentEventFixture({
      id: 'att-event-1',
      executionId: 'r1::execution',
    });
    const activity = activityEventFixture({
      id: 'activity-1',
      created_at: '2026-01-01T00:00:05.000Z',
      execution_id: 'r1::execution',
    });
    const events = [
      cutUserMessage,
      cutStarted,
      attachment,
      activity,
      cutTerminated,
      threadStarted,
    ] as TimelineEvent[];

    const thread = threadWithoutParentHistory(withPermissions(conversationOf(events)));

    expect(thread.events).toEqual([cutStarted, cutTerminated, threadStarted]);
  });

  it('returns an empty-parent thread starting at thread_started unchanged', () => {
    const conversation = withPermissions(conversationOf([threadStarted]));

    expect(threadWithoutParentHistory(conversation)).toBe(conversation);
  });

  it('drops the compaction summary of the copied history and keeps the rest of the state', () => {
    const conversation = conversationOf(
      [...completedRoundTimeline('r1'), threadStarted],
      summaryOf({ covered_round_ids: ['r1'] })
    );
    const stored = withPermissions({
      ...conversation,
      state: { ...conversation.state, prompt: { responses: {} } },
    });

    const thread = threadWithoutParentHistory(stored);

    expect(thread.state).toEqual({ prompt: { responses: {} } });
  });

  it('returns a conversation without thread_started as is', () => {
    const conversation = withPermissions(conversationOf(twoRounds));

    expect(threadWithoutParentHistory(conversation)).toBe(conversation);
  });
});

const reader: CurrentUser = { id: 'user-1', username: 'user-1', isAdmin: false };

const parentOf = (
  overrides: Partial<ConversationWithoutRounds> = {}
): ConversationWithoutRounds => ({
  id: 'parent-1',
  agent_id: 'agent-1',
  user: { id: 'user-1', username: 'user-1', type: 'user' },
  title: 'Parent conversation',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:01:00.000Z',
  ...overrides,
});

describe('toThreadSummary', () => {
  const started = threadStartedEvent('thread-1', {
    created_at: '2026-01-01T00:02:00.000Z',
    actor: { type: EventActorType.user, id: 'user-1' },
  });

  const sourceOf = (events: TimelineEvent[]): ConversationProperties =>
    ({
      user_id: 'user-1',
      user_name: 'user-1',
      user_type: 'user',
      title: 'Side question',
      created_at: '2026-01-01T00:02:00.000Z',
      updated_at: '2026-01-01T00:03:00.000Z',
      events,
    }) as ConversationProperties;

  const summaryOfEvents = (events: TimelineEvent[]) =>
    toThreadSummary({ id: 'thread-1', source: sourceOf(events), user: reader, parent: parentOf() });

  it('reads only the events after thread_started', () => {
    const summary = summaryOfEvents([...twoRounds, started, ...completedRoundTimeline('r3')]);

    expect(summary.user_message).toEqual(userMessageEvent('r3'));
    expect(summary.message_count).toBe(2);
  });

  it('counts user messages and agent responses, not pauses', () => {
    const summary = summaryOfEvents([
      started,
      ...completedRoundTimeline('r2'),
      ...pausedRoundTimeline('r3'),
    ]);

    expect(summary.message_count).toBe(3);
  });

  it('shows no message for a thread nobody wrote in yet', () => {
    const summary = summaryOfEvents([...twoRounds, started]);

    expect(summary.user_message).toBeUndefined();
    expect(summary.message_count).toBe(0);
    expect(summary.participant_count).toBe(0);
  });

  it('counts the distinct users who wrote after thread_started', () => {
    const fromOther = {
      ...userMessageEvent('r4'),
      actor: { type: EventActorType.user, id: 'user-2' },
    } as TimelineEvent;

    const summary = summaryOfEvents([
      ...twoRounds,
      started,
      ...completedRoundTimeline('r3'),
      fromOther,
      userMessageEvent('r5'),
    ]);

    expect(summary.participant_count).toBe(2);
  });

  it('returns the thread fields a bubble shows', () => {
    expect(summaryOfEvents([started])).toEqual({
      id: 'thread-1',
      user: { id: 'user-1', username: 'user-1', type: 'user' },
      title: 'Side question',
      created_at: '2026-01-01T00:02:00.000Z',
      updated_at: '2026-01-01T00:03:00.000Z',
      read: false,
      permissions: {
        rename: true,
        delete: false,
        update_access_control: false,
        feedback: true,
      },
      message_count: 0,
      participant_count: 0,
    });
  });
});

describe('toThread', () => {
  const source = {
    user_id: 'user-2',
    user_name: 'ana',
    user_type: 'user',
    title: 'Side question',
    created_at: '2026-01-01T00:02:00.000Z',
    updated_at: '2026-01-01T00:03:00.000Z',
    read_by: [{ userId: 'user-1' }],
    status: ConversationRoundStatus.awaitingPrompt,
  } as ConversationProperties;

  it('returns only what the sidebar shows of a thread', () => {
    expect(toThread({ id: 'thread-1', source, user: reader, parent: parentOf() })).toEqual({
      id: 'thread-1',
      user: { id: 'user-2', username: 'ana', type: 'user' },
      title: 'Side question',
      created_at: '2026-01-01T00:02:00.000Z',
      updated_at: '2026-01-01T00:03:00.000Z',
      read: true,
      permissions: {
        rename: true,
        delete: false,
        update_access_control: false,
        feedback: false,
      },
      status: ConversationRoundStatus.awaitingPrompt,
    });
  });

  it('is unread for a user who has not read it', () => {
    expect(
      toThread({
        id: 'thread-1',
        source,
        user: { ...reader, id: 'user-2' },
        parent: parentOf(),
      }).read
    ).toBe(false);
  });

  it('derives rename from the parent and feedback from the thread creator', () => {
    const thread = toThread({
      id: 'thread-1',
      source,
      user: { id: 'user-2', username: 'ana', isAdmin: false },
      parent: parentOf(),
    });

    expect(thread.permissions).toEqual({
      rename: false,
      delete: false,
      update_access_control: false,
      feedback: true,
    });
  });
});
