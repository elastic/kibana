/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import type { Conversation, ConversationEvent } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useThreadParentConversation } from '../../../hooks/threads/use_thread';
import { createExecutionStartedEvent } from './items/execution_started.factory';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';
import { createThreadCreatedEvent } from './items/thread_created_event.factory';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { ThreadParentMessage } from './thread_parent_message';

jest.mock('../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));

jest.mock('../../../hooks/threads/use_thread', () => ({
  useThreadParentConversation: jest.fn(),
}));

const mockChatMessageText = jest.fn();

jest.mock('./response/chat_message_text', () => ({
  ChatMessageText: (props: { content: string }) => {
    mockChatMessageText(props);
    return <div data-test-subj="chatMessageText">{props.content}</div>;
  },
}));

const turn = (turnNumber: number): ConversationEvent[] => {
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
    {
      ...terminated,
      data: {
        ...terminated.data,
        outcome: { type: 'responded', response: { message: `Answer ${turnNumber}` } },
      },
    },
  ];
};

const attachments: VersionedAttachment[] = [];

const parent: Conversation = {
  id: 'parent-1',
  agent_id: 'agent-1',
  user: { username: 'test' },
  title: 'Parent',
  created_at: '2026-11-26T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
  rounds: [],
  attachments,
  events: [
    ...turn(1),
    ...turn(2),
    createThreadCreatedEvent({
      id: 'thread-created-1',
      data: { conversation_id: 'thread-1', cut_event_id: 'terminated-2' },
    }),
    ...turn(3),
  ],
};

const setParent = (result: { data?: Conversation; isInitialLoading?: boolean }) =>
  jest.mocked(useThreadParentConversation).mockReturnValue({
    data: undefined,
    isInitialLoading: false,
    ...result,
  } as ReturnType<typeof useThreadParentConversation>);

const setEmbedded = (isEmbeddedContext: boolean) =>
  jest.mocked(useConversationContext).mockReturnValue({
    isEmbeddedContext,
  } as ReturnType<typeof useConversationContext>);

const renderMessage = (threadId = 'thread-1') =>
  render(
    <EuiProvider>
      <ThreadParentMessage parentConversationId="parent-1" threadId={threadId} />
    </EuiProvider>
  );

const renderedMessage = () => screen.queryByTestId('agentBuilderThreadParentMessage');

describe('ThreadParentMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setEmbedded(false);
  });

  it('reads the parent it is given', () => {
    setParent({ data: parent });
    renderMessage();

    expect(useThreadParentConversation).toHaveBeenCalledWith('parent-1');
  });

  it('shows a skeleton while the parent loads', () => {
    setParent({ isInitialLoading: true });
    renderMessage();

    expect(screen.getByTestId('agentBuilderThreadParentMessageLoading')).toBeInTheDocument();
    expect(renderedMessage()).not.toBeInTheDocument();
  });

  it('keeps the same space before the line below in the page and in the sidebar', () => {
    setParent({ data: parent });

    const { unmount } = renderMessage();
    expect(renderedMessage()).toHaveStyleRule('padding-block', '24px 0');
    unmount();

    setEmbedded(true);
    renderMessage();
    expect(renderedMessage()).toHaveStyleRule('padding-block', '4px calc(24px - 4px)');
  });

  it('renders the response the thread was started at, read-only, with the parent attachments', () => {
    setParent({ data: parent });
    renderMessage();

    expect(screen.getByTestId('agentBuilderThreadParentMessage')).toHaveTextContent('Answer 2');
    expect(mockChatMessageText).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Answer 2',
        conversationId: 'parent-1',
        conversationAttachments: attachments,
        stepsFromPreviousTurns: [],
        readOnly: true,
      })
    );
  });

  it.each([
    ['the parent failed to load', undefined, 'thread-1'],
    ['the parent does not record the thread', parent, 'unknown-thread'],
  ])('renders nothing when %s', (_label, data, threadId) => {
    setParent({ data });
    renderMessage(threadId);

    expect(renderedMessage()).not.toBeInTheDocument();
  });

  it('renders nothing when the thread was started at a turn without a response', () => {
    const failed = createExecutionTerminatedEvent({
      id: 'terminated-4',
      execution_id: 'execution-4',
      trigger_event_id: 'user-4',
    });

    setParent({
      data: {
        ...parent,
        events: [
          createUserMessageEvent({ id: 'user-4' }),
          createExecutionStartedEvent({
            id: 'started-4',
            execution_id: 'execution-4',
            trigger_event_id: 'user-4',
          }),
          {
            ...failed,
            data: { ...failed.data, outcome: { type: 'responded', response: { message: '' } } },
          },
          createThreadCreatedEvent({
            id: 'thread-created-1',
            data: { conversation_id: 'thread-1', cut_event_id: 'terminated-4' },
          }),
        ],
      },
    });
    renderMessage();

    expect(renderedMessage()).not.toBeInTheDocument();
  });
});
