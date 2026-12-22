/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationRoundStepType } from '@kbn/agent-builder-common';
import type { ConversationEvent } from '@kbn/agent-builder-common';
import { createExecutionFailedEvent } from './items/execution_failed_event.factory';
import { createExecutionStartedEvent } from './items/execution_started.factory';
import { createExecutionStepEvent } from './items/execution_step.factory';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { resolveParentReference, resolveParentTurnsUpToCut } from './parent_reference';

const reasoningStep = (reasoning: string) => ({
  type: ConversationRoundStepType.reasoning as const,
  reasoning,
});

const turn = (turnNumber: number, reasoning: string): ConversationEvent[] => {
  const terminated = createExecutionTerminatedEvent({
    id: `terminated-${turnNumber}`,
    execution_id: `execution-${turnNumber}`,
    trigger_event_id: `user-${turnNumber}`,
  });
  return [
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
      data: { step: reasoningStep(reasoning), sequence: 0 },
    }),
    {
      ...terminated,
      data: {
        ...terminated.data,
        outcome: { type: 'responded', response: { message: `Answer ${turnNumber}` } },
      },
    },
  ];
};

describe('resolveParentReference', () => {
  it('resolves the matching cut turn from parent events', () => {
    const parentEvents: ConversationEvent[] = [
      ...turn(1, 'step-1'),
      ...turn(2, 'step-2'),
      ...turn(3, 'step-3'),
    ];

    expect(resolveParentReference(parentEvents, 'terminated-1')).toMatchObject({
      executionId: 'execution-1',
      response: { message: 'Answer 1' },
    });

    expect(resolveParentReference(parentEvents, 'terminated-2')).toMatchObject({
      executionId: 'execution-2',
      response: { message: 'Answer 2' },
    });
  });

  const singleTurnEvents: ConversationEvent[] = turn(1, 'step-1');

  it.each([
    ['parent events are undefined', undefined, 'terminated-1'],
    ['parent events are empty', [], 'terminated-1'],
    ['cutEventId is undefined', singleTurnEvents, undefined],
    ['cutEventId does not match any event', singleTurnEvents, 'unknown-terminal'],
    ['cutEventId is not a turn terminal event', singleTurnEvents, 'user-1'],
  ])('returns undefined when %s', (_label, events, cutEventId) => {
    expect(resolveParentReference(events, cutEventId)).toBeUndefined();
  });

  it('resolves all parent turns up to the cut turn while excluding later turns', () => {
    const parentEvents: ConversationEvent[] = [
      ...turn(1, 'step-1'),
      ...turn(2, 'step-2'),
      ...turn(3, 'step-3'),
    ];

    expect(
      resolveParentTurnsUpToCut(parentEvents, 'terminated-2').map(
        (parentTurn) => parentTurn.executionId
      )
    ).toEqual(['execution-1', 'execution-2']);
    expect(resolveParentTurnsUpToCut(parentEvents, 'unknown-terminal')).toEqual([]);
  });

  it('resolves a failed cut turn as well', () => {
    const parentEvents: ConversationEvent[] = [
      ...turn(1, 'step-1'),
      createUserMessageEvent({ id: 'user-2' }),
      createExecutionStartedEvent({
        id: 'started-2',
        execution_id: 'execution-2',
        trigger_event_id: 'user-2',
      }),
      createExecutionFailedEvent({
        id: 'failed-2',
        execution_id: 'execution-2',
        trigger_event_id: 'user-2',
      }),
    ];

    expect(resolveParentReference(parentEvents, 'failed-2')).toMatchObject({
      executionId: 'execution-2',
      status: 'failed',
    });
    expect(
      resolveParentTurnsUpToCut(parentEvents, 'failed-2').map(
        (parentTurn) => parentTurn.executionId
      )
    ).toEqual(['execution-1', 'execution-2']);
  });
});
