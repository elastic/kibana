/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  ConversationRoundStepType,
  EventActorType,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import type { Conversation, ConversationEvent } from '@kbn/agent-builder-common';
import { useConversation } from './use_conversation';
import { useThreadParent, type ThreadParent } from './threads/use_thread';
import { createUserMessageEvent } from '../components/conversations/timeline/items/user_message_event.factory';
import { createExecutionStartedEvent } from '../components/conversations/timeline/items/execution_started.factory';
import { createExecutionStepEvent } from '../components/conversations/timeline/items/execution_step.factory';
import { createExecutionPausedEvent } from '../components/conversations/timeline/items/execution_paused_event.factory';
import { createExecutionTerminatedEvent } from '../components/conversations/timeline/items/execution_terminated_event.factory';
import { createPromptResponseEvent } from '../components/conversations/timeline/items/prompt_response_event.factory';
import { useStepsFromSavedTurns } from './use_steps_from_saved_turns';

jest.mock('./use_conversation', () => ({ useConversation: jest.fn() }));
jest.mock('./threads/use_thread', () => ({ useThreadParent: jest.fn() }));

const turn = (turnNumber: number, reasoning: string) => [
  createUserMessageEvent({ id: `user-${turnNumber}` }),
  createExecutionStartedEvent({
    id: `started-${turnNumber}`,
    execution_id: `execution-${turnNumber}`,
    trigger_event_id: `user-${turnNumber}`,
  }),
  createExecutionStepEvent({
    id: `step-${turnNumber}`,
    execution_id: `execution-${turnNumber}`,
    trigger_event_id: `user-${turnNumber}`,
    data: { step: { type: ConversationRoundStepType.reasoning, reasoning }, sequence: 0 },
  }),
  createExecutionTerminatedEvent({
    id: `terminated-${turnNumber}`,
    execution_id: `execution-${turnNumber}`,
    trigger_event_id: `user-${turnNumber}`,
  }),
];

const threadStartedEvent: ConversationEvent = {
  id: 'thread-started-1',
  type: TimelineEventType.threadStarted,
  created_at: '2026-11-26T10:00:00.000Z',
  actor: { type: EventActorType.user, id: 'user-1' },
  data: {},
};

const setConversation = (conversation?: Partial<Conversation>) =>
  jest
    .mocked(useConversation)
    .mockReturnValue({ conversation } as ReturnType<typeof useConversation>);

const setThreadParent = (parentConversation?: Partial<Conversation>) =>
  jest.mocked(useThreadParent).mockReturnValue(
    parentConversation
      ? ({
          id: 'parent-1',
          title: 'Parent',
          href: '/parent-1',
          onClick: jest.fn(),
          conversation: parentConversation as Conversation,
        } satisfies ThreadParent)
      : undefined
  );

describe('useStepsFromSavedTurns', () => {
  beforeEach(() => {
    setThreadParent(undefined);
  });

  it('returns the steps of every saved turn in order', () => {
    setConversation({ events: [...turn(1, 'first'), ...turn(2, 'second')] } as Conversation);

    const { result } = renderHook(() => useStepsFromSavedTurns());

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

  it('prepends earlier parent turns up to the cut turn without duplicating it or including later parent turns', () => {
    const cutTurnEvents = turn(2, 'cut-turn').slice(1);
    setConversation({
      events: [...cutTurnEvents, threadStartedEvent, ...turn(4, 'thread-turn')],
    });
    setThreadParent({
      events: [...turn(1, 'earlier-parent'), ...turn(2, 'cut-turn'), ...turn(3, 'later-parent')],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'earlier-parent' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'cut-turn' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-turn' },
    ]);
  });

  it('returns only the thread turns when the cut turn is the first parent turn', () => {
    const cutTurnEvents = turn(1, 'cut-turn').slice(1);
    setConversation({
      events: [...cutTurnEvents, threadStartedEvent, ...turn(3, 'thread-turn')],
    });
    setThreadParent({
      events: [...turn(1, 'cut-turn'), ...turn(2, 'later-parent')],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'cut-turn' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-turn' },
    ]);
  });

  it('prepends earlier parent turns for a paused-and-resumed cut turn without duplicating either half', () => {
    const pausedTurnUser = createUserMessageEvent({ id: 'user-2' });
    const pausedStart = createExecutionStartedEvent({
      id: 'started-2a',
      execution_id: 'execution-2a',
      trigger_event_id: pausedTurnUser.id,
    });
    const pausedStep = createExecutionStepEvent({
      id: 'step-2a',
      execution_id: 'execution-2a',
      trigger_event_id: pausedTurnUser.id,
      data: {
        step: { type: ConversationRoundStepType.reasoning, reasoning: 'cut-paused' },
        sequence: 0,
      },
    });
    const pausedTerminal = createExecutionPausedEvent({
      id: 'paused-2a',
      execution_id: 'execution-2a',
      trigger_event_id: pausedTurnUser.id,
    });
    const promptResponse = createPromptResponseEvent({
      id: 'answer-2b',
      data: { prompt_requested_event_id: pausedTerminal.id, responses: {} },
    });
    const resumedStart = createExecutionStartedEvent({
      id: 'started-2b',
      execution_id: 'execution-2b',
      trigger_event_id: promptResponse.id,
    });
    const resumedStep = createExecutionStepEvent({
      id: 'step-2b',
      execution_id: 'execution-2b',
      trigger_event_id: promptResponse.id,
      data: {
        step: { type: ConversationRoundStepType.reasoning, reasoning: 'cut-resumed' },
        sequence: 0,
      },
    });
    const resumedTerminal = createExecutionTerminatedEvent({
      id: 'terminated-2b',
      execution_id: 'execution-2b',
      trigger_event_id: promptResponse.id,
    });

    const cutTurnEvents = [
      pausedStart,
      pausedStep,
      pausedTerminal,
      promptResponse,
      resumedStart,
      resumedStep,
      resumedTerminal,
    ];

    setConversation({
      events: [...cutTurnEvents, threadStartedEvent, ...turn(4, 'thread-turn')],
    });
    setThreadParent({
      events: [
        ...turn(1, 'earlier-parent'),
        pausedTurnUser,
        ...cutTurnEvents,
        ...turn(3, 'later-parent'),
      ],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'earlier-parent' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'cut-paused' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'cut-resumed' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-turn' },
    ]);
  });

  it('returns only the thread turns when the cut execution is missing from parent events', () => {
    const cutTurnEvents = turn(2, 'cut-turn').slice(1);
    setConversation({
      events: [...cutTurnEvents, threadStartedEvent, ...turn(4, 'thread-turn')],
    });
    setThreadParent({
      events: [...turn(1, 'unrelated-parent')],
    });

    const { result } = renderHook(() => useStepsFromSavedTurns());

    expect(result.current).toEqual([
      { type: ConversationRoundStepType.reasoning, reasoning: 'cut-turn' },
      { type: ConversationRoundStepType.reasoning, reasoning: 'thread-turn' },
    ]);
  });
});
