/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useSyncExternalStore } from 'react';
import { act, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  ConversationOriginType,
  ConversationRoundStepType,
  EventActorType,
  type AgentDefinition,
  type Conversation,
  type ConversationEvent,
} from '@kbn/agent-builder-common';
import { useThreadParentConversation } from '../../../hooks/threads/use_thread';
import { createExecutionFailedEvent } from './items/execution_failed_event.factory';
import { createExecutionStartedEvent } from './items/execution_started.factory';
import { createExecutionStepEvent } from './items/execution_step.factory';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { createVersionedAttachment } from './items/versioned_attachment.factory';
import { ThreadParentMessage } from './thread_parent_message';

jest.mock('../../../hooks/threads/use_thread', () => ({
  useThreadParentConversation: jest.fn(),
}));

const mockChatMessageText = jest.fn();
jest.mock('./response/chat_message_text', () => ({
  ChatMessageText: (props: Record<string, unknown>) => {
    mockChatMessageText(props);
    return <div data-test-subj="mockChatMessageText">{String(props.content)}</div>;
  },
}));

const mockJsonCodeBlock = jest.fn();
jest.mock('./event_steps/json_code_block', () => ({
  JsonCodeBlock: (props: Record<string, unknown>) => {
    mockJsonCodeBlock(props);
    return <div data-test-subj="mockJsonCodeBlock" />;
  },
}));

const mockExecutionFailedEvent = jest.fn();
jest.mock('./items/execution_failed_event', () => ({
  ExecutionFailedEvent: (props: Record<string, unknown>) => {
    mockExecutionFailedEvent(props);
    return <div data-test-subj="mockExecutionFailedEvent" />;
  },
}));

const mockRefetch: ReturnType<typeof useThreadParentConversation>['refetch'] = jest.fn();

const makeQueryResult = (overrides: { data?: Partial<Conversation>; isFetching?: boolean }) =>
  ({
    data: overrides.data as Conversation | undefined,
    isFetching: overrides.isFetching ?? false,
    refetch: mockRefetch,
  }) as ReturnType<typeof useThreadParentConversation>;

const singleTurnEvents = (
  response: { message: string; structured_output?: Record<string, unknown> } = {
    message: 'Parent answer 1',
  }
): ConversationEvent[] => {
  const terminated = createExecutionTerminatedEvent({
    id: 'terminated-1',
    execution_id: 'execution-1',
    trigger_event_id: 'user-1',
  });
  return [
    createUserMessageEvent({
      id: 'user-1',
      actor: {
        type: EventActorType.user,
        id: 'user-1',
        origin: { type: ConversationOriginType.Slack },
      },
    }),
    createExecutionStartedEvent({
      id: 'started-1',
      execution_id: 'execution-1',
      trigger_event_id: 'user-1',
    }),
    createExecutionStepEvent({
      id: 'step-1',
      execution_id: 'execution-1',
      trigger_event_id: 'user-1',
      data: {
        step: { type: ConversationRoundStepType.reasoning, reasoning: 'thinking' },
        sequence: 0,
      },
    }),
    {
      ...terminated,
      data: {
        ...terminated.data,
        outcome: { type: 'responded', response },
      },
    },
  ];
};

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

describe('ThreadParentMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useThreadParentConversation).mockReset();
  });

  it('shows a loading skeleton while the parent conversation is fetching without cached data', () => {
    jest.mocked(useThreadParentConversation).mockReturnValue(makeQueryResult({ isFetching: true }));

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-1" />
    );

    expect(screen.getByTestId('agentBuilderThreadParentMessageLoading')).toBeInTheDocument();
    expect(mockChatMessageText).not.toHaveBeenCalled();
    expect(mockRefetch).not.toHaveBeenCalled();
  });

  it('shows a loading skeleton while refetching a stale cached parent that lacks the cut event', () => {
    jest.mocked(useThreadParentConversation).mockReturnValue(
      makeQueryResult({
        data: { id: 'parent-1', events: singleTurnEvents() },
        isFetching: true,
      })
    );

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-2" />
    );

    expect(screen.getByTestId('agentBuilderThreadParentMessageLoading')).toBeInTheDocument();
    expect(mockChatMessageText).not.toHaveBeenCalled();
    expect(mockRefetch).not.toHaveBeenCalled();
  });

  it('keeps rendering the resolved parent turn while a background refetch is in flight', () => {
    jest.mocked(useThreadParentConversation).mockReturnValue(
      makeQueryResult({
        data: { id: 'parent-1', events: singleTurnEvents() },
        isFetching: true,
      })
    );

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-1" />
    );

    expect(screen.getByTestId('agentBuilderThreadParentMessage')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderThreadParentMessageLoading')).not.toBeInTheDocument();
  });

  it('renders the parent response read-only with agent header, attachments, and steps for lookup', () => {
    const parentAttachments = [createVersionedAttachment({ id: 'parent-att-1' })];
    const agent = { id: 'agent-1', name: 'Elastic AI' } as AgentDefinition;
    jest.mocked(useThreadParentConversation).mockReturnValue(
      makeQueryResult({
        data: {
          id: 'parent-1',
          attachments: parentAttachments,
          events: singleTurnEvents(),
        },
      })
    );

    renderWithProviders(
      <ThreadParentMessage
        parentConversationId="parent-1"
        cutEventId="terminated-1"
        agent={agent}
      />
    );

    expect(screen.getByTestId('agentBuilderThreadParentMessage')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderTimelineAvatar')).toBeInTheDocument();
    expect(screen.getByText('Elastic AI')).toBeInTheDocument();
    expect(screen.getByText('via Slack')).toBeInTheDocument();
    expect(mockRefetch).not.toHaveBeenCalled();
    expect(mockChatMessageText).toHaveBeenCalledWith({
      content: 'Parent answer 1',
      steps: [{ type: ConversationRoundStepType.reasoning, reasoning: 'thinking' }],
      conversationAttachments: parentAttachments,
      attachmentRefs: undefined,
      conversationId: 'parent-1',
      readOnly: true,
      codeBlockBackground: 'plain',
    });
  });

  it('renders structured output with JsonCodeBlock', () => {
    const structuredOutput = { answer: 42 };
    jest.mocked(useThreadParentConversation).mockReturnValue(
      makeQueryResult({
        data: {
          id: 'parent-1',
          events: singleTurnEvents({ message: '', structured_output: structuredOutput }),
        },
      })
    );

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-1" />
    );

    expect(mockJsonCodeBlock).toHaveBeenCalledWith({ data: structuredOutput });
    expect(mockChatMessageText).not.toHaveBeenCalled();
  });

  it('renders failed parent cut turns with ExecutionFailedEvent', () => {
    const failedEvent = createExecutionFailedEvent({
      id: 'failed-1',
      execution_id: 'execution-1',
      trigger_event_id: 'user-1',
    });
    jest.mocked(useThreadParentConversation).mockReturnValue(
      makeQueryResult({
        data: {
          id: 'parent-1',
          events: [
            createUserMessageEvent({ id: 'user-1' }),
            createExecutionStartedEvent({
              id: 'started-1',
              execution_id: 'execution-1',
              trigger_event_id: 'user-1',
            }),
            failedEvent,
          ],
        },
      })
    );

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="failed-1" />
    );

    expect(mockExecutionFailedEvent).toHaveBeenCalledWith({ event: failedEvent });
    expect(mockChatMessageText).not.toHaveBeenCalled();
  });

  it('refetches a stale cached parent once when it lacks the cut event', () => {
    const staleResult = makeQueryResult({
      data: { id: 'parent-1', events: singleTurnEvents() },
      isFetching: false,
    });
    jest.mocked(useThreadParentConversation).mockReturnValue(staleResult);

    const { rerender } = renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-2" />
    );

    expect(screen.queryByTestId('agentBuilderThreadParentMessage')).not.toBeInTheDocument();
    expect(mockRefetch).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider>
        <EuiProvider>
          <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-2" />
        </EuiProvider>
      </I18nProvider>
    );
    expect(mockRefetch).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider>
        <EuiProvider>
          <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-3" />
        </EuiProvider>
      </I18nProvider>
    );
    expect(mockRefetch).toHaveBeenCalledTimes(2);
  });

  it('does not refetch after a cold fetch returns a parent without the cut event', () => {
    let queryResult = makeQueryResult({ isFetching: true });
    const listeners = new Set<() => void>();
    jest.mocked(useThreadParentConversation).mockImplementation(() =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => queryResult
      )
    );

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-2" />
    );
    expect(screen.getByTestId('agentBuilderThreadParentMessageLoading')).toBeInTheDocument();
    expect(mockRefetch).not.toHaveBeenCalled();

    act(() => {
      queryResult = makeQueryResult({
        data: { id: 'parent-1', events: singleTurnEvents() },
        isFetching: false,
      });
      listeners.forEach((listener) => listener());
    });

    expect(screen.queryByTestId('agentBuilderThreadParentMessageLoading')).not.toBeInTheDocument();
    expect(mockRefetch).not.toHaveBeenCalled();
  });

  it('renders nothing without refetching when the parent fetch failed without data', () => {
    jest
      .mocked(useThreadParentConversation)
      .mockReturnValue(makeQueryResult({ data: undefined, isFetching: false }));

    renderWithProviders(
      <ThreadParentMessage parentConversationId="parent-1" cutEventId="terminated-1" />
    );

    expect(screen.queryByTestId('agentBuilderThreadParentMessage')).not.toBeInTheDocument();
    expect(mockRefetch).not.toHaveBeenCalled();
  });
});
