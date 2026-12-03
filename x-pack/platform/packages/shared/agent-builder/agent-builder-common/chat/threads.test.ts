/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventActorType, TimelineEventType } from './timeline_events';
import type { ConversationEvent } from './timeline_events';
import { canStartThreadAt, threadCutAt } from './threads';

const actor = { type: EventActorType.user, id: 'u1' };
const createdAt = '2026-01-01T00:00:00.000Z';

const userMessage = (id: string, steer?: { execution_id: string }): ConversationEvent => ({
  id,
  type: TimelineEventType.userMessage,
  created_at: createdAt,
  actor,
  data: { message: `m-${id}`, ...(steer ? { steer } : {}) },
});

const started = (executionId: string, triggerId: string): ConversationEvent => ({
  id: `${executionId}::started`,
  type: TimelineEventType.executionStarted,
  execution_id: executionId,
  trigger_event_id: triggerId,
  created_at: createdAt,
  actor,
  data: { trigger_type: 'user_message' },
});

const terminated = (
  executionId: string,
  outcome: 'responded' | 'prompt_requested' = 'responded'
): ConversationEvent => ({
  id: `${executionId}::terminal`,
  type: TimelineEventType.executionTerminated,
  execution_id: executionId,
  created_at: createdAt,
  actor,
  data: {
    outcome:
      outcome === 'prompt_requested'
        ? { type: 'prompt_requested', prompts: [] }
        : { type: 'responded', response: { message: 'done' } },
  },
});

const failed = (executionId: string): ConversationEvent => ({
  id: `${executionId}::terminal`,
  type: TimelineEventType.executionFailed,
  execution_id: executionId,
  created_at: createdAt,
  actor,
  data: { error: { code: 'x', message: 'x' } },
});

const round = (id: string, end: ConversationEvent): ConversationEvent[] => [
  userMessage(`${id}::message`),
  started(`${id}::execution`, `${id}::message`),
  end,
];

const answered = round('r1', terminated('r1::execution'));

describe('threadCutAt', () => {
  it('cuts just before a user message', () => {
    expect(threadCutAt(answered, 'r1::message')).toBe(0);
  });

  it('cuts just after an answer', () => {
    expect(threadCutAt(answered, 'r1::execution::terminal')).toBe(3);
  });

  it('cuts just after a failed run', () => {
    const events = [...answered, ...round('r2', failed('r2::execution'))];

    expect(threadCutAt(events, 'r2::execution::terminal')).toBe(6);
  });

  it('refuses a steer sent into a running round', () => {
    const events = [
      ...answered,
      userMessage('r2::message'),
      started('r2::execution', 'r2::message'),
      userMessage('steer', { execution_id: 'r2::execution' }),
    ];

    expect(threadCutAt(events, 'steer')).toBeUndefined();
  });

  it('refuses a round paused on a prompt', () => {
    const events = [...answered, ...round('r2', terminated('r2::execution', 'prompt_requested'))];

    expect(threadCutAt(events, 'r2::execution::terminal')).toBeUndefined();
  });

  it('refuses a message sent while a round is paused on a prompt', () => {
    const events = [
      ...answered,
      ...round('r2', terminated('r2::execution', 'prompt_requested')),
      userMessage('while-paused'),
    ];

    expect(threadCutAt(events, 'while-paused')).toBeUndefined();
    expect(threadCutAt(events, 'r2::message')).toBe(3);
  });

  it('refuses any other event or an unknown id', () => {
    expect(threadCutAt(answered, 'r1::execution::started')).toBeUndefined();
    expect(threadCutAt(answered, 'missing')).toBeUndefined();
  });
});

describe('canStartThreadAt', () => {
  it('is true where a thread can cut and false elsewhere', () => {
    expect(canStartThreadAt(answered, 'r1::execution::terminal')).toBe(true);
    expect(canStartThreadAt(answered, 'r1::execution::started')).toBe(false);
  });
});
