/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CompactionSummary,
  Conversation,
  ConversationWithPermissions,
  TimelineEvent,
} from '@kbn/agent-builder-common';
import { EventActorType, TimelineEventType } from '@kbn/agent-builder-common';
import {
  completedRoundTimeline,
  eventsNativeConversation,
  abortedExec0Timeline,
  failedExec0Timeline,
  pausedRoundTimeline,
  userMessageEvent,
} from '../../../test_utils/timeline';
import { eventsToRounds } from './events_to_rounds';
import { copyForThread, cutIndexForThread, threadWithoutParentHistory } from './threads';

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
      {
        id: 'activity-1',
        type: 'title_updated',
        created_at: '2026-01-01T00:00:00.000Z',
        actor: { type: EventActorType.agent, id: 'agent-1' },
        data: { previous_title: 'a', title: 'b' },
      } as unknown as TimelineEvent,
    ];

    expect(cutIndexForThread(events)).toBe(twoRounds.length);
  });

  it('extends the default cut over trailing standalone messages', () => {
    const standalone = { ...userMessageEvent('standalone'), id: 'standalone-message' };

    expect(cutIndexForThread([...twoRounds, standalone])).toBe(twoRounds.length + 1);
  });

  it('extends the default cut over the attachment events of a trailing message', () => {
    const message = { ...userMessageEvent('no-run'), id: 'no-run-message' };
    const attachment = {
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
    } as unknown as TimelineEvent;

    expect(cutIndexForThread([...twoRounds, message, attachment])).toBe(twoRounds.length + 2);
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

  it('cuts a failed turn in by default, since it ended', () => {
    const events = [...completedRoundTimeline('r1'), ...failedExec0Timeline('r2')];

    expect(cutIndexForThread(events)).toBe(events.length);
  });

  it('leaves a round paused on a prompt out of the default cut', () => {
    const events = [...completedRoundTimeline('r1'), ...pausedRoundTimeline('r2')];

    expect(cutIndexForThread(events)).toBe(completedRoundTimeline('r1').length);
  });

  it('cuts just before a user message', () => {
    expect(cutIndexForThread(twoRounds, 'r2::user_message')).toBe(
      completedRoundTimeline('r1').length
    );
  });

  it('cuts just after an execution terminated event', () => {
    const terminal = terminalOf(twoRounds, 'r1');

    expect(cutIndexForThread(twoRounds, terminal.id)).toBe(twoRounds.indexOf(terminal) + 1);
  });

  it.each([
    ['failed', failedExec0Timeline('r2')],
    ['aborted', abortedExec0Timeline('r2')],
  ])('cuts just after a %s run', (_, round) => {
    const events = [...completedRoundTimeline('r1'), ...round, ...completedRoundTimeline('r3')];
    const end = round[round.length - 1];

    expect(cutIndexForThread(events, end.id)).toBe(events.indexOf(end) + 1);
  });

  it('refuses a cut at a turn paused on a prompt', () => {
    const events = [...completedRoundTimeline('r1'), ...pausedRoundTimeline('r2')];

    expect(() => cutIndexForThread(events, terminalOf(events, 'r2').id)).toThrow(
      /is not supported/
    );
  });

  it('refuses a cut before a steer sent during a run', () => {
    const steer = {
      ...userMessageEvent('steer'),
      id: 'steer-message',
      data: { message: 'focus on errors', steer: { execution_id: 'r2::execution' } },
    } as TimelineEvent;
    const events = [...twoRounds, steer];

    expect(() => cutIndexForThread(events, steer.id)).toThrow(/is not supported/);
  });

  it('refuses a cut at any other event or an unknown id', () => {
    const started = twoRounds.find((event) => event.type === TimelineEventType.executionStarted);

    expect(() => cutIndexForThread(twoRounds, started?.id)).toThrow(/is not supported/);
    expect(() => cutIndexForThread(twoRounds, 'missing')).toThrow(/is not supported/);
  });
});

describe('copyForThread', () => {
  it('copies events up to the cut unchanged, with their rounds', () => {
    const copy = copyForThread(conversationOf(twoRounds), 'r2::user_message');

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

    const copy = copyForThread(stale, 'r2::user_message');

    expect(copy.rounds).toEqual(eventsToRounds(completedRoundTimeline('r1')));
  });

  it('copies nothing from a parent without events', () => {
    expect(copyForThread(conversationOf([]))).toEqual({ events: [], rounds: [] });
  });

  it('keeps the compaction summary when every round it covers is copied', () => {
    const summary = summaryOf({
      covered_round_ids: ['r1'],
      summarized_up_to: { event_id: terminalOf(twoRounds, 'r1').id },
    });

    const copy = copyForThread(conversationOf(twoRounds, summary), 'r2::user_message');

    expect(copy.compactionSummary).toBe(summary);
  });

  it('drops the compaction summary when it covers a round past the cut', () => {
    const summary = summaryOf({
      summarized_round_count: 2,
      covered_round_ids: ['r1', 'r2'],
      summarized_up_to: { event_id: terminalOf(twoRounds, 'r2').id },
    });

    const copy = copyForThread(conversationOf(twoRounds, summary), 'r2::user_message');

    expect(copy.compactionSummary).toBeUndefined();
  });
});

describe('threadWithoutParentHistory', () => {
  const withPermissions = (conversation: Conversation): ConversationWithPermissions => ({
    ...conversation,
    permissions: { rename: true, delete: true, update_access_control: false },
  });

  it('drops the events copied from the parent and their rounds', () => {
    const threadStarted = {
      id: 'thread-started',
      type: TimelineEventType.threadStarted,
      created_at: '2026-01-01T00:02:00.000Z',
      actor: { type: EventActorType.user, id: 'u1', username: 'user1' },
      data: {},
    } as TimelineEvent;
    const events = [
      ...completedRoundTimeline('r1'),
      threadStarted,
      ...completedRoundTimeline('r2'),
    ];

    const thread = threadWithoutParentHistory(withPermissions(conversationOf(events)));

    expect(thread.events).toEqual([threadStarted, ...completedRoundTimeline('r2')]);
    expect(thread.rounds.map(({ id }) => id)).toEqual(['r2']);
  });

  it('drops the compaction summary of the copied history and keeps the rest of the state', () => {
    const threadStarted = {
      id: 'thread-started',
      type: TimelineEventType.threadStarted,
      created_at: '2026-01-01T00:02:00.000Z',
      actor: { type: EventActorType.user, id: 'u1', username: 'user1' },
      data: {},
    } as TimelineEvent;
    const conversation = conversationOf(
      [...completedRoundTimeline('r1'), threadStarted],
      summaryOf({ covered_round_ids: ['r1'] })
    );
    const stored = withPermissions({
      ...conversation,
      state: { ...conversation.state, dynamic_tool_ids: ['tool-1'] },
    });

    const thread = threadWithoutParentHistory(stored);

    expect(thread.state).toEqual({ dynamic_tool_ids: ['tool-1'] });
  });

  it('returns a conversation without thread_started as is', () => {
    const conversation = withPermissions(conversationOf(twoRounds));

    expect(threadWithoutParentHistory(conversation)).toBe(conversation);
  });
});
