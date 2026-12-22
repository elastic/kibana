/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { ConversationAccessControlMode, EventActorType } from '@kbn/agent-builder-common';
import { createExecutionStartedEvent } from '../components/conversations/timeline/items/execution_started.factory';
import { createUserMessageEvent } from '../components/conversations/timeline/items/user_message_event.factory';
import { useStreamingContext } from '../context/streaming/streaming_context';
import { useConversation } from './use_conversation';
import { useCurrentUser } from './use_current_user';
import { useIsSendLockedByRun } from './use_is_send_locked_by_run';

jest.mock('./use_conversation', () => ({
  ...jest.requireActual('./use_conversation'),
  useConversation: jest.fn(),
}));
jest.mock('../context/conversation/use_conversation_id', () => ({
  useConversationId: jest.fn(() => 'conversation-1'),
}));
jest.mock('../context/streaming/streaming_context', () => ({ useStreamingContext: jest.fn() }));
jest.mock('./use_current_user', () => ({ useCurrentUser: jest.fn() }));

const mockUseConversation = jest.mocked(useConversation);
const mockUseStreamingContext = jest.mocked(useStreamingContext);
const mockUseCurrentUser = jest.mocked(useCurrentUser);

const events = [
  createUserMessageEvent({
    id: 'message-1',
    actor: { type: EventActorType.user, id: 'dev' },
  }),
  createExecutionStartedEvent({
    execution_id: 'round-1::execution',
    trigger_event_id: 'message-1',
  }),
];

const setUp = ({
  streamType,
  isPublic = false,
  hasLock = true,
  updatedAt = new Date().toISOString(),
}: {
  /** The stream this browser has on the conversation, if any. */
  streamType?: 'send' | 'resume' | 'attach';
  isPublic?: boolean;
  hasLock?: boolean;
  updatedAt?: string;
}) => {
  mockUseCurrentUser.mockReturnValue({ currentUser: { uid: 'me' } } as never);
  mockUseStreamingContext.mockReturnValue({
    activeStreams: new Map(streamType ? [['conversation-1', { type: streamType }]] : []),
  } as never);
  mockUseConversation.mockReturnValue({
    conversation: {
      events,
      updated_at: updatedAt,
      active_execution: hasLock
        ? { execution_id: 'execution-1', timeline_execution_id: 'round-1::execution' }
        : undefined,
      access_control: {
        access_mode: isPublic
          ? ConversationAccessControlMode.Public
          : ConversationAccessControlMode.Private,
        entries: [],
      },
    },
  } as never);
  return renderHook(() => useIsSendLockedByRun()).result.current;
};

describe('useIsSendLockedByRun', () => {
  it('is on while the agent runs for someone else', () => {
    expect(setUp({})).toBe(true);
  });

  it('is off when the agent is not running', () => {
    expect(setUp({ hasLock: false })).toBe(false);
  });

  it('is off for a run sent from this browser, which belongs to the current user', () => {
    expect(setUp({ streamType: 'send' })).toBe(false);
  });

  it("treats a run resumed from this browser as the current user's, even before the saved conversation knows about it", () => {
    expect(setUp({ streamType: 'resume', hasLock: false })).toBe(false);
    expect(setUp({ streamType: 'resume', hasLock: false, isPublic: true })).toBe(true);
  });

  it("is on while this browser shows another participant's run it attached to", () => {
    expect(setUp({ streamType: 'attach' })).toBe(true);
  });

  it('is on for everyone in a public conversation, a run started in this browser included', () => {
    expect(setUp({ isPublic: true, streamType: 'send' })).toBe(true);
    expect(setUp({ isPublic: true })).toBe(true);
  });

  it('is off when the lock is older than the time a run can last', () => {
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    expect(setUp({ updatedAt: anHourAgo })).toBe(false);
  });
});
