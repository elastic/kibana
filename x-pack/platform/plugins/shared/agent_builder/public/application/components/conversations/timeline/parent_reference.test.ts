/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationRoundStepType } from '@kbn/agent-builder-common';
import type { ConversationEvent } from '@kbn/agent-builder-common';
import { createExecutionStartedEvent } from './items/execution_started.factory';
import { createExecutionStepEvent } from './items/execution_step.factory';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';
import { createThreadCreatedEvent } from './items/thread_created_event.factory';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { resolveParentReference } from './parent_reference';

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

const threadCreated = (conversationId: string, cutEventId?: string) =>
  createThreadCreatedEvent({
    id: `thread-created-${conversationId}`,
    data: {
      conversation_id: conversationId,
      ...(cutEventId ? { cut_event_id: cutEventId } : {}),
    },
  });

describe('resolveParentReference', () => {
  it('resolves the turn each thread was started at and the steps before it', () => {
    const parentEvents: ConversationEvent[] = [
      ...turn(1, 'step-1'),
      threadCreated('thread-a', 'terminated-1'),
      ...turn(2, 'step-2'),
      threadCreated('thread-b', 'terminated-2'),
      ...turn(3, 'step-3'),
    ];

    const referenceA = resolveParentReference(parentEvents, 'thread-a');

    expect(referenceA?.turn).toMatchObject({
      executionId: 'execution-1',
      response: { message: 'Answer 1' },
      steps: [reasoningStep('step-1')],
    });
    expect(referenceA?.previousSteps).toEqual([]);

    const referenceB = resolveParentReference(parentEvents, 'thread-b');

    expect(referenceB?.turn).toMatchObject({
      executionId: 'execution-2',
      response: { message: 'Answer 2' },
      steps: [reasoningStep('step-2')],
    });
    expect(referenceB?.previousSteps).toEqual([reasoningStep('step-1')]);
  });

  const unmatchedParentEvents: ConversationEvent[] = [
    ...turn(1, 'step-1'),
    threadCreated('thread-no-cut'),
    threadCreated('thread-missing-turn', 'unknown-terminal'),
  ];

  it.each([
    ['parent events are undefined', undefined, 'thread-1'],
    ['parent events are empty', [], 'thread-1'],
    ['thread id is undefined', unmatchedParentEvents, undefined],
    ['no thread_created matches the thread id', unmatchedParentEvents, 'unknown-thread'],
    ['thread_created omits cut_event_id', unmatchedParentEvents, 'thread-no-cut'],
    ['cut_event_id does not match any turn', unmatchedParentEvents, 'thread-missing-turn'],
  ])('returns undefined when %s', (_label, events, threadId) => {
    expect(resolveParentReference(events, threadId)).toBeUndefined();
  });
});
