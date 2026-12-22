/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConversationOriginType,
  EventActorType,
  TimelineTriggerType,
  type ConversationEvent,
} from '@kbn/agent-builder-common';
import { createExecutionPausedEvent } from '../components/conversations/timeline/items/execution_paused_event.factory';
import { createPromptResponseEvent } from '../components/conversations/timeline/items/prompt_response_event.factory';
import { createExecutionStartedEvent } from '../components/conversations/timeline/items/execution_started.factory';
import { createUserMessageEvent } from '../components/conversations/timeline/items/user_message_event.factory';
import { findRunAskerId, isSendLockedByRun } from './run_asker';

const askedBy = (userId: string) =>
  createUserMessageEvent({ id: 'message-1', actor: { type: EventActorType.user, id: userId } });

const started = (overrides = {}) =>
  createExecutionStartedEvent({
    id: 'started-1',
    execution_id: 'round-1::execution',
    trigger_event_id: 'message-1',
    ...overrides,
  });

describe('findRunAskerId', () => {
  it('finds the author of the message that triggered the run', () => {
    const events: ConversationEvent[] = [askedBy('dev'), started()];

    expect(findRunAskerId(events, 'round-1::execution')).toBe('dev');
  });

  it('follows a resume back to the run that asked the question', () => {
    const events: ConversationEvent[] = [
      askedBy('dev'),
      started(),
      createExecutionPausedEvent({ id: 'paused-1', execution_id: 'round-1::execution' }),
      createPromptResponseEvent({
        id: 'answer-1',
        actor: { type: EventActorType.user, id: 'dev' },
        data: { prompt_requested_event_id: 'paused-1', responses: {} },
      }),
      started({
        id: 'started-2',
        execution_id: 'round-1::execution::1',
        trigger_event_id: 'answer-1',
      }),
    ];

    expect(findRunAskerId(events, 'round-1::execution::1')).toBe('dev');
  });

  it('has no asker for a run that background work started', () => {
    const events: ConversationEvent[] = [
      started({
        trigger_event_id: 'report-1',
        data: { trigger_type: TimelineTriggerType.agentMessage },
      }),
    ];

    expect(findRunAskerId(events, 'round-1::execution')).toBeUndefined();
  });

  it('has no asker for a message from an external system', () => {
    const events: ConversationEvent[] = [
      createUserMessageEvent({
        id: 'message-1',
        actor: {
          type: EventActorType.user,
          id: 'U123',
          origin: { type: ConversationOriginType.Slack },
        },
      }),
      started(),
    ];

    expect(findRunAskerId(events, 'round-1::execution')).toBeUndefined();
  });

  it('has no asker when the events do not show who asked', () => {
    expect(findRunAskerId([started()], 'round-1::execution')).toBeUndefined();
    expect(findRunAskerId(undefined, 'round-1::execution')).toBeUndefined();
    expect(findRunAskerId([askedBy('dev'), started()], undefined)).toBeUndefined();
  });
});

describe('isSendLockedByRun', () => {
  const running = { isRunActive: true, isPublic: false, currentUserId: 'me' };

  it('turns Send off for a person who did not ask', () => {
    expect(isSendLockedByRun({ ...running, askerId: 'dev' })).toBe(true);
  });

  it('leaves Send on for the person who asked', () => {
    expect(isSendLockedByRun({ ...running, askerId: 'me' })).toBe(false);
  });

  it('turns Send off for everyone in a public conversation, the person who asked included', () => {
    expect(isSendLockedByRun({ ...running, isPublic: true, askerId: 'me' })).toBe(true);
    expect(isSendLockedByRun({ ...running, isPublic: true, askerId: 'dev' })).toBe(true);
  });

  it('leaves Send on when the agent is not running', () => {
    expect(isSendLockedByRun({ ...running, isRunActive: false, askerId: 'dev' })).toBe(false);
  });

  it('leaves Send on when no person asked for the run, or the asker is unknown', () => {
    expect(isSendLockedByRun({ ...running, askerId: undefined })).toBe(false);
    expect(isSendLockedByRun({ ...running, isPublic: true, askerId: undefined })).toBe(false);
  });
});
