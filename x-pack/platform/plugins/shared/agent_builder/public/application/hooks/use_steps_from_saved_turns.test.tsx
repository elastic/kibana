/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  ConversationParentRelation,
  ConversationRoundStepType,
  EventActorType,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import type { Conversation, ThreadStartedEvent } from '@kbn/agent-builder-common';
import { useConversation } from './use_conversation';
import { useThreadParentConversation } from './threads/use_thread';
import { createUserMessageEvent } from '../components/conversations/timeline/items/user_message_event.factory';
import { createExecutionStartedEvent } from '../components/conversations/timeline/items/execution_started.factory';
import { createExecutionStepEvent } from '../components/conversations/timeline/items/execution_step.factory';
import { createExecutionTerminatedEvent } from '../components/conversations/timeline/items/execution_terminated_event.factory';
import { useStepsFromSavedTurns } from './use_steps_from_saved_turns';

jest.mock('./use_conversation', () => ({ useConversation: jest.fn() }));
jest.mock('./threads/use_thread', () => ({
  useThreadParentConversation: jest.fn(),
}));

const turn = (n: number, reasoning: string) => [
  createUserMessageEvent({ id: `user-${n}` }),
  createExecutionStartedEvent({
    id: `started-${n}`,
    execution_id: `execution-${n}`,
    trigger_event_id: `user-${n}`,
  }),
  createExecutionStepEvent({
    id: `step-${n}`,
    execution_id: `execution-${n}`,
    trigger_event_id: `user-${n}`,
    data: { step: { type: ConversationRoundStepType.reasoning, reasoning }, sequence: 0 },
  }),
  createExecutionTerminatedEvent({
    id: `terminated-${n}`,
    execution_id: `execution-${n}`,
    trigger_event_id: `user-${n}`,
  }),
];

const threadStarted = (cutEventId?: string): ThreadStartedEvent => ({
  id: 'thread_started::thread-1',
  type: TimelineEventType.threadStarted,
  created_at: '2025-01-01T00:00:00.000Z',
  actor: { type: EventActorType.user, id: 'user-1' },
  data: cutEventId ? { cut_event_id: cutEventId } : {},
});

const setConversation = (conversation?: Partial<Conversation>) =>
  jest
    .mocked(useConversation)
    .mockReturnValue({ conversation } as ReturnType<typeof useConversation>);

const setParentConversation = (parentConversation?: Partial<Conversation>) =>
  jest.mocked(useThreadParentConversation).mockReturnValue({
    data: parentConversation as Conversation | undefined,
  } as ReturnType<typeof useThreadParentConversation>);

describe('useStepsFromSavedTurns', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setParentConversation(undefined);
  });

  it('returns the steps of every saved turn in order', () => {
    setConversation({ events: [...turn(1, 'first'), ...turn(2, 'second')] });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(useThreadParentConversation).toHaveBeenCalledWith(undefined);
    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'first' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'second' },
    ]);
  });

  it('returns nothing without a conversation', () => {
    setConversation(undefined);

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(result.current).toEqual([]);
  });

  it('prepends parent steps up to the cut turn for a thread and excludes later parent turns', () => {
    setConversation({
      id: 'thread-1',
      parent_conversation: {
        id: 'parent-conv',
        relation: ConversationParentRelation.thread,
      },
      events: [threadStarted('terminated-2'), ...turn(10, 'thread-step')],
    });
    setParentConversation({
      id: 'parent-conv',
      events: [...turn(1, 'parent-1'), ...turn(2, 'parent-2'), ...turn(3, 'parent-after-cut')],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(useThreadParentConversation).toHaveBeenCalledWith('parent-conv');
    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'parent-1' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'parent-2' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-step' },
    ]);
  });

  it('returns only thread steps when the parent conversation has not loaded or there is no cut', () => {
    setConversation({
      id: 'thread-1',
      parent_conversation: {
        id: 'parent-conv',
        relation: ConversationParentRelation.thread,
      },
      events: [threadStarted(), ...turn(10, 'thread-step')],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(useThreadParentConversation).toHaveBeenCalledWith(undefined);
    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-step' },
    ]);
  });
});
