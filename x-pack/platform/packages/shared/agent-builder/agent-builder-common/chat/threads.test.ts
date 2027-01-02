/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventActorType, TimelineEventType } from './timeline_events';
import type { ConversationEvent } from './timeline_events';
import { canStartThreadAt } from './threads';

const actor = { type: EventActorType.user, id: 'u1' };
const createdAt = '2026-01-01T00:00:00.000Z';

const userMessage = (id: string): ConversationEvent => ({
  id,
  type: TimelineEventType.userMessage,
  created_at: createdAt,
  actor,
  data: { message: `m-${id}` },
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

describe('canStartThreadAt', () => {
  it('accepts an agent response and a failed run', () => {
    expect(canStartThreadAt(terminated('r1::execution'))).toBe(true);
    expect(canStartThreadAt(failed('r1::execution'))).toBe(true);
  });

  it('refuses a pause, a user message and any other event', () => {
    expect(canStartThreadAt(terminated('r1::execution', 'prompt_requested'))).toBe(false);
    expect(canStartThreadAt(userMessage('r1::message'))).toBe(false);
    expect(canStartThreadAt(started('r1::execution', 'r1::message'))).toBe(false);
  });
});
