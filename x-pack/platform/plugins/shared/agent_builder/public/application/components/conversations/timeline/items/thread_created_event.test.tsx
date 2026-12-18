/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { PropsWithChildren } from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useAgentId, useIsSharedConversation } from '../../../../hooks/use_conversation';
import { useConversationLink } from '../../../../hooks/use_conversation_link';
import { useUserMessageAuthor } from '../../../../hooks/use_user_message_author';
import { ThreadCreatedEvent } from './thread_created_event';
import { createThreadCreatedEvent, createThreadSummary } from './thread_created_event.factory';
import { createUserMessageEvent } from './user_message_event.factory';

jest.mock('../../../../hooks/use_conversation', () => ({
  useAgentId: jest.fn(),
  useIsSharedConversation: jest.fn(),
}));
jest.mock('../../../../hooks/use_conversation_link', () => ({ useConversationLink: jest.fn() }));
jest.mock('../../../../hooks/use_user_message_author', () => ({
  useUserMessageAuthor: jest.fn(),
}));
jest.mock('../../../../hooks/use_report_ui_click', () => ({
  useReportUiClick: () => mockReportUiClick,
}));

const mockReportUiClick = jest.fn();

const wrapper = ({ children }: PropsWithChildren) => (
  <EuiProvider>
    <I18nProvider>{children}</I18nProvider>
  </EuiProvider>
);

describe('ThreadCreatedEvent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAgentId).mockReturnValue('agent-1');
    jest.mocked(useIsSharedConversation).mockReturnValue(false);
    jest.mocked(useUserMessageAuthor).mockReturnValue({
      name: 'Jane Doe',
      isCurrentUser: false,
    });
    jest
      .mocked(useConversationLink)
      .mockImplementation(({ agentId, conversationId }) =>
        agentId && conversationId
          ? { href: `/app/agent_builder/agents/${agentId}/conversations/${conversationId}` }
          : undefined
      );
  });

  it('renders the thread title link, first-message preview, and activity counts', () => {
    render(
      <ThreadCreatedEvent event={createThreadCreatedEvent()} summary={createThreadSummary()} />,
      { wrapper }
    );

    const link = screen.getByTestId('agentBuilderThreadCreatedLink');
    expect(link).toHaveTextContent('Spike at the end of the window');
    expect(link).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/agent-1/conversations/thread-1'
    );
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderThreadCreatedPreview')).toHaveTextContent(
      'Compare with the previous 24 hours'
    );
    const participants = screen.getByTestId('agentBuilderThreadCreatedParticipants');
    expect(participants).toHaveTextContent('2');
    expect(participants).not.toHaveAttribute('aria-label');
    expect(screen.getByText('2 participants')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveTextContent(
      '10 messages'
    );
  });

  it('renders the Empty state without a preview or participants badge on a private conversation', () => {
    render(
      <ThreadCreatedEvent
        event={createThreadCreatedEvent()}
        summary={createThreadSummary({
          title: '',
          user_message: undefined,
          message_count: 0,
          participant_count: 0,
        })}
      />,
      { wrapper }
    );

    const link = screen.getByTestId('agentBuilderThreadCreatedLink');
    expect(link).toHaveTextContent('Empty');
    expect(link).toHaveAccessibleName('Open empty thread');
    expect(screen.queryByTestId('agentBuilderThreadCreatedPreview')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderThreadCreatedParticipants')).not.toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveTextContent(
      '0 messages'
    );
  });

  it('shows the participant count badge on a shared conversation even when empty', () => {
    jest.mocked(useIsSharedConversation).mockReturnValue(true);
    render(
      <ThreadCreatedEvent
        event={createThreadCreatedEvent()}
        summary={createThreadSummary({
          title: '',
          user_message: undefined,
          message_count: 0,
          participant_count: 0,
        })}
      />,
      { wrapper }
    );

    const participants = screen.getByTestId('agentBuilderThreadCreatedParticipants');
    expect(participants).toHaveTextContent('0');
    expect(screen.getByText('0 participants')).toBeInTheDocument();
  });

  it('hides the participant count badge on a private conversation with a single participant', () => {
    render(
      <ThreadCreatedEvent
        event={createThreadCreatedEvent()}
        summary={createThreadSummary({
          message_count: 2,
          participant_count: 1,
        })}
      />,
      { wrapper }
    );

    expect(screen.queryByTestId('agentBuilderThreadCreatedParticipants')).not.toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveTextContent(
      '2 messages'
    );
  });

  it('omits the preview when the first user message is whitespace only', () => {
    render(
      <ThreadCreatedEvent
        event={createThreadCreatedEvent()}
        summary={createThreadSummary({
          user_message: createUserMessageEvent({ data: { message: '   \n   ' } }),
        })}
      />,
      { wrapper }
    );

    expect(screen.queryByTestId('agentBuilderThreadCreatedPreview')).not.toBeInTheDocument();
  });

  it('links via New thread while the title is still generating after messages arrive', () => {
    render(
      <ThreadCreatedEvent
        event={createThreadCreatedEvent()}
        summary={createThreadSummary({
          title: '',
          message_count: 1,
          participant_count: 1,
        })}
      />,
      { wrapper }
    );

    expect(screen.getByTestId('agentBuilderThreadCreatedLink')).toHaveTextContent('New thread');
    expect(screen.getByTestId('agentBuilderThreadCreatedPreview')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveTextContent(
      '1 message'
    );
  });

  it('shows a loading skeleton in the footer while summaries are loading', () => {
    render(<ThreadCreatedEvent event={createThreadCreatedEvent()} isSummaryLoading={true} />, {
      wrapper,
    });

    expect(screen.getByTestId('agentBuilderThreadCreatedLink')).toHaveTextContent('New thread');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderThreadCreatedMessageCount')).not.toBeInTheDocument();
  });

  it('keeps the New thread link without a footer when the summary is missing', () => {
    render(<ThreadCreatedEvent event={createThreadCreatedEvent()} isSummaryLoading={false} />, {
      wrapper,
    });

    expect(screen.getByTestId('agentBuilderThreadCreatedLink')).toHaveTextContent('New thread');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderThreadCreatedMessageCount')).not.toBeInTheDocument();
  });

  it('shows the label without a link until the agent is known', () => {
    jest.mocked(useAgentId).mockReturnValue(undefined);
    render(<ThreadCreatedEvent event={createThreadCreatedEvent()} />, { wrapper });

    expect(screen.getByText('New thread')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderThreadCreatedLink')).not.toBeInTheDocument();
  });

  it('invokes link.onClick when the thread link is clicked', () => {
    const onClick = jest.fn((event: React.MouseEvent) => event.preventDefault());
    jest.mocked(useConversationLink).mockReturnValue({
      href: '/app/agent_builder/agents/agent-1/conversations/thread-1',
      onClick,
    });

    render(
      <ThreadCreatedEvent event={createThreadCreatedEvent()} summary={createThreadSummary()} />,
      { wrapper }
    );

    fireEvent.click(screen.getByTestId('agentBuilderThreadCreatedLink'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('reports the click on the thread link', () => {
    render(
      <ThreadCreatedEvent event={createThreadCreatedEvent()} summary={createThreadSummary()} />,
      { wrapper }
    );

    fireEvent.click(screen.getByTestId('agentBuilderThreadCreatedLink'));

    expect(mockReportUiClick).toHaveBeenCalledWith({
      ebt_element: 'agentBuilder.pageContent',
      ebt_action: 'thread_go_to_thread',
      element_kind: 'link',
    });
  });

  describe('relative last update time', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('renders relative time and refreshes it as time passes', () => {
      jest.setSystemTime(new Date('2025-01-01T11:55:10.000Z'));

      render(
        <ThreadCreatedEvent
          event={createThreadCreatedEvent()}
          summary={createThreadSummary({ updated_at: '2025-01-01T11:55:00.000Z' })}
        />,
        { wrapper }
      );

      expect(screen.getByText('a few seconds ago')).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      expect(screen.getByText('a minute ago')).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(4 * 60_000);
      });
      expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    });

    it('clamps minor future clock skew to a few seconds ago', () => {
      jest.setSystemTime(new Date('2025-01-01T11:54:55.000Z'));

      render(
        <ThreadCreatedEvent
          event={createThreadCreatedEvent()}
          summary={createThreadSummary({ updated_at: '2025-01-01T11:55:00.000Z' })}
        />,
        { wrapper }
      );

      expect(screen.getByText('a few seconds ago')).toBeInTheDocument();
    });

    it('syncs the reference clock when updated_at changes on a slow refresh cadence', () => {
      jest.setSystemTime(new Date('2025-01-03T12:00:00.000Z'));
      const event = createThreadCreatedEvent();

      const { rerender } = render(
        <ThreadCreatedEvent
          event={event}
          summary={createThreadSummary({ updated_at: '2025-01-01T12:00:00.000Z' })}
        />,
        { wrapper }
      );
      expect(screen.getByText('2 days ago')).toBeInTheDocument();

      jest.setSystemTime(new Date('2025-01-03T12:25:00.000Z'));
      rerender(
        <ThreadCreatedEvent
          event={event}
          summary={createThreadSummary({ updated_at: '2025-01-03T12:20:00.000Z' })}
        />
      );

      expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    });

    it('does not schedule a refresh interval for an invalid updated_at timestamp', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        render(
          <ThreadCreatedEvent
            event={createThreadCreatedEvent()}
            summary={createThreadSummary({ updated_at: 'not-a-timestamp' })}
          />,
          { wrapper }
        );

        expect(jest.getTimerCount()).toBe(0);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
