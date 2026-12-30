/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  createToolCallStep,
  createSubstitutionStep,
} from '@kbn/agent-builder-common/chat/conversation';
import { createExecutionTerminatedEvent } from './items/execution_terminated_event.factory';
import { createExecutionPausedEvent } from './items/execution_paused_event.factory';
import { createExecutionFailedEvent } from './items/execution_failed_event.factory';
import { createExecutionAbortedEvent } from './items/execution_aborted_event.factory';
import type { AgentDefinition } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { TimelineItem } from './types';
import { Timeline } from './timeline';
import { useHasOtherAuthors } from './use_has_other_authors';

jest.mock('./use_has_other_authors', () => ({
  useHasOtherAuthors: jest.fn(),
}));

jest.mock('../../../context/conversation/use_conversation_id', () => ({
  useConversationId: () => 'conv-1',
}));
const mockOnResponseRender = jest.fn();
jest.mock('./response/response_message', () => ({
  ResponseMessage: ({
    isLoading,
    conversationId,
    executionId: responseExecutionId,
    attachmentRefs,
    conversationAttachments,
    isLatest,
    isActive,
  }: {
    isLatest?: boolean;
    isActive?: boolean;
    isLoading: boolean;
    conversationId?: string;
    executionId?: string;
    attachmentRefs?: Array<{ attachment_id: string }>;
    conversationAttachments?: Array<{ id: string }>;
  }) => {
    mockOnResponseRender(responseExecutionId);
    return (
      <div
        data-test-subj="response"
        data-conversation-id={conversationId}
        data-latest={String(isLatest)}
        data-active={String(isActive)}
        data-refs={attachmentRefs?.map((ref) => ref.attachment_id).join(',')}
        data-attachments={conversationAttachments?.map((attachment) => attachment.id).join(',')}
      >
        {isLoading ? 'loading' : 'done'}
      </div>
    );
  },
}));
jest.mock('./response/chat_message_text', () => ({
  ChatMessageText: ({ content }: { content: string }) => <span>{content}</span>,
}));
jest.mock('./attachments/attachment_references', () => ({
  AttachmentReferences: ({
    attachmentRefs,
    actorFilter,
  }: {
    attachmentRefs?: Array<{ attachment_id: string }>;
    actorFilter?: string[];
  }) => (
    <div
      data-test-subj="references"
      data-refs={attachmentRefs?.map((ref) => ref.attachment_id).join(',')}
      data-actors={actorFilter?.join(',')}
    />
  ),
}));

const steps = [
  createToolCallStep({ tool_call_id: 'tc-1', tool_id: 'search', params: {}, results: [] }),
  createToolCallStep({ tool_call_id: 'tc-2', tool_id: 'read', params: {}, results: [] }),
];
const executionId = 'round-1::execution';

const running: TimelineItem = {
  kind: 'agentTurn',
  key: executionId,
  executionId,
  status: 'running',
  startedAt: '2026-01-01T00:00:00.000Z',
  steps,
  response: { message: 'Hel' },
};
const terminal = createExecutionTerminatedEvent({ execution_id: executionId });
const completedLive: TimelineItem = {
  ...running,
  status: 'completed',
  terminal,
  response: undefined,
};
const completedSaved: TimelineItem = { ...completedLive, steps: [...steps] };
const failed: TimelineItem = {
  ...running,
  status: 'failed',
  terminal: createExecutionFailedEvent({ execution_id: executionId }),
  response: undefined,
};
const aborted: TimelineItem = {
  ...running,
  status: 'aborted',
  terminal: createExecutionAbortedEvent({ execution_id: executionId }),
  response: undefined,
};

const renderTimeline = (item: TimelineItem, conversationAttachments?: VersionedAttachment[]) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <Timeline items={[item]} conversationAttachments={conversationAttachments} />
      </EuiProvider>
    </I18nProvider>
  );

describe('AgentTurn', () => {
  beforeEach(() => {
    mockOnResponseRender.mockClear();
    jest.mocked(useHasOtherAuthors).mockReturnValue(true);
  });

  it.each([running, completedLive, failed, aborted])(
    'does not leave an empty steps wrapper in a $status turn with only hidden steps',
    (item) => {
      renderTimeline({
        ...item,
        steps: [
          createSubstitutionStep({
            trigger: 'round_start',
            threshold_tokens: 1000,
            substituted_tool_calls: [{ round_id: 'round-1', tool_call_id: 'tc-1' }],
          }),
        ],
      });
      expect(screen.queryByTestId('agentBuilderThinkingPanel')).not.toBeInTheDocument();
      const content =
        item.status === 'failed'
          ? screen.getByTestId('agentBuilderExecutionFailed')
          : item.status === 'aborted'
            ? screen.getByText('Response stopped by Jane Doe')
            : screen.getByTestId('response');
      expect(content.parentElement?.previousElementSibling).toBeNull();
    }
  );

  it('gives the response what it needs to render attachments', () => {
    const conversationAttachments = [{ id: 'att-1' } as VersionedAttachment];
    renderTimeline(
      {
        ...completedSaved,
        attachmentRefs: [{ attachment_id: 'att-1', version: 2 }],
        triggerAttachmentRefs: [{ attachment_id: 'att-2', version: 1 }],
      },
      conversationAttachments
    );

    const response = screen.getByTestId('response');
    expect(response).toHaveAttribute('data-conversation-id', 'conv-1');
    expect(response).toHaveAttribute('data-refs', 'att-1');
    expect(response).toHaveAttribute('data-attachments', 'att-1');

    const references = screen.getByTestId('references');
    expect(references).toHaveAttribute('data-refs', 'att-2');
    expect(references).toHaveAttribute('data-actors', 'agent,system');
  });

  it('lists attachments created in the turn only once it has completed', () => {
    renderTimeline({ ...running, triggerAttachmentRefs: [{ attachment_id: 'att-2', version: 1 }] });

    expect(screen.queryByTestId('references')).not.toBeInTheDocument();
  });

  it('renders the steps of an answered pause even though it has no response', () => {
    const answeredPause: TimelineItem = {
      ...completedSaved,
      terminal: createExecutionPausedEvent({ execution_id: executionId }),
    };
    renderTimeline(answeredPause);

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
  });

  it('renders the steps that ran above a collapsed error line for a failed turn', () => {
    renderTimeline(failed);

    fireEvent.click(screen.getByRole('button', { name: /tool/ }));
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
    expect(screen.getByText('2 tools stopped')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderExecutionFailedToggle')).toHaveTextContent(
      'An error occurred'
    );
    expect(screen.queryByTestId('agentBuilderExecutionError')).not.toBeInTheDocument();
  });

  it('expands the error details on click and keeps them open through the saved replacement', () => {
    const { rerender } = renderTimeline(failed);

    fireEvent.click(screen.getByTestId('agentBuilderExecutionFailedToggle'));
    expect(screen.getByTestId('agentBuilderExecutionError')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderExecutionErrorRetryButton')).not.toBeInTheDocument();

    rerender(
      <I18nProvider>
        <EuiProvider>
          <Timeline items={[{ ...failed, steps: [...steps] }]} />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.getByTestId('agentBuilderExecutionError')).toBeInTheDocument();
  });

  it('renders the steps that ran above the stopped notice for an aborted turn', () => {
    renderTimeline(aborted);

    fireEvent.click(screen.getByRole('button', { name: /tool/ }));
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
    expect(screen.getByText('2 tools stopped')).toBeInTheDocument();
    expect(screen.getByText('Response stopped by Jane Doe')).toBeInTheDocument();
  });

  it('keeps an expanded tool group open through completion and the saved replacement', () => {
    const { rerender } = renderTimeline(running);
    expect(screen.queryByTestId('agentBuilderToolCallStep')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
    expect(screen.getByTestId('response')).toHaveTextContent('loading');

    rerender(
      <I18nProvider>
        <EuiProvider>
          <Timeline items={[completedLive]} />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
    expect(screen.getByTestId('response')).toHaveTextContent('done');

    rerender(
      <I18nProvider>
        <EuiProvider>
          <Timeline items={[completedSaved]} />
        </EuiProvider>
      </I18nProvider>
    );
    expect(screen.getAllByTestId('agentBuilderToolCallStep')).toHaveLength(2);
  });

  it('renders a running turn whose only content is the model reasoning streamed so far', () => {
    renderTimeline({ ...running, steps: [], response: undefined, modelReasoning: 'Let me think.' });

    expect(screen.getByRole('button', { name: 'Thinking…' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByTestId('agentBuilderModelReasoning')).toHaveTextContent('Let me think.');
  });

  it('shows no "Thinking…" row once the turn is over', () => {
    renderTimeline({ ...completedLive, modelReasoning: 'Let me think.' });

    expect(screen.queryByRole('button', { name: 'Thinking…' })).not.toBeInTheDocument();
    expect(screen.queryByText('Let me think.')).not.toBeInTheDocument();
  });

  describe('rendering cost while a later turn streams', () => {
    const renderCount = (id: string) =>
      mockOnResponseRender.mock.calls.filter(([renderedId]) => renderedId === id).length;

    const oldTurn: TimelineItem = {
      ...completedSaved,
      key: 'round-0::execution',
      executionId: 'round-0::execution',
    };
    const streamingTurn = (message: string): TimelineItem => ({
      ...running,
      key: 'round-1::execution',
      executionId: 'round-1::execution',
      response: { message },
    });

    const renderItems = (items: TimelineItem[]) => (
      <I18nProvider>
        <EuiProvider>
          <Timeline items={items} />
        </EuiProvider>
      </I18nProvider>
    );

    it('does not render a completed turn again when only the streaming turn changes', () => {
      const { rerender } = render(renderItems([oldTurn, streamingTurn('Hel')]));
      expect(renderCount('round-0::execution')).toBe(1);
      expect(renderCount('round-1::execution')).toBe(1);

      rerender(renderItems([oldTurn, streamingTurn('Hello')]));

      expect(renderCount('round-1::execution')).toBe(2);
      expect(renderCount('round-0::execution')).toBe(1);
    });

    it('renders a completed turn again when its item changes', () => {
      const { rerender } = render(renderItems([oldTurn]));

      rerender(renderItems([{ ...oldTurn, steps: [...steps] }]));

      expect(renderCount('round-0::execution')).toBe(2);
    });
  });

  describe('reply actions', () => {
    const older: TimelineItem = { ...completedSaved, key: 'older', executionId: 'older' };
    const newer: TimelineItem = { ...completedSaved, key: 'newer', executionId: 'newer' };

    it('marks only the newest reply as the latest one', () => {
      render(
        <I18nProvider>
          <EuiProvider>
            <Timeline items={[older, newer]} />
          </EuiProvider>
        </I18nProvider>
      );

      const [first, second] = screen.getAllByTestId('response');
      expect(first).toHaveAttribute('data-latest', 'false');
      expect(second).toHaveAttribute('data-latest', 'true');
    });

    it('activates a reply while it is hovered or has focus', () => {
      render(
        <I18nProvider>
          <EuiProvider>
            <Timeline items={[older, newer]} />
          </EuiProvider>
        </I18nProvider>
      );

      const [first] = screen.getAllByTestId('response');
      expect(first).toHaveAttribute('data-active', 'false');

      fireEvent.mouseEnter(first);
      expect(first).toHaveAttribute('data-active', 'true');

      fireEvent.mouseLeave(first);
      expect(first).toHaveAttribute('data-active', 'false');

      fireEvent.focus(first);
      expect(first).toHaveAttribute('data-active', 'true');
    });
  });

  describe('in a conversation with a single person', () => {
    const agent = { id: 'agent-1', name: 'Elastic AI Agent' } as AgentDefinition;
    const older: TimelineItem = { ...completedSaved, key: 'older', executionId: 'older' };
    const newer: TimelineItem = { ...completedSaved, key: 'newer', executionId: 'newer' };

    const renderReplies = (hasOtherAuthors: boolean) => {
      jest.mocked(useHasOtherAuthors).mockReturnValue(hasOtherAuthors);
      return render(
        <I18nProvider>
          <EuiProvider>
            <Timeline items={[older, newer]} agent={agent} />
          </EuiProvider>
        </I18nProvider>
      );
    };

    it('has no agent name and puts the avatar on the newest reply only', () => {
      renderReplies(false);

      const [olderColumn, newerColumn] = screen.getAllByTestId('agentBuilderTimelineAvatar');
      expect(screen.queryByText('Elastic AI Agent')).not.toBeInTheDocument();
      expect(olderColumn).toBeEmptyDOMElement();
      expect(newerColumn).not.toBeEmptyDOMElement();
    });

    it('shows the name and avatar on every reply when several people take part', () => {
      renderReplies(true);

      const columns = screen.getAllByTestId('agentBuilderTimelineAvatar');
      expect(screen.getAllByText('Elastic AI Agent')).toHaveLength(2);
      columns.forEach((column) => expect(column).not.toBeEmptyDOMElement());
    });
  });
});
