/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { EventActorType, TimelineEventType } from '@kbn/agent-builder-common';
import type { TimelineItem } from './types';
import { createUserMessageEvent } from './items/user_message_event.factory';
import { createAttachmentAddedEvent } from './items/attachment_added_event.factory';
import {
  createThreadCreatedEvent,
  createThreadSummary,
} from './items/thread_created_event.factory';
import { createAttachmentItem, createCustomEventItem } from './items/timeline_item.factory';
import { createVersionedAttachment } from './items/versioned_attachment.factory';
import { Timeline } from './timeline';

jest.mock('./items/user_message_event', () => ({ UserMessageEvent: () => null }));
jest.mock('./thread_started_divider', () => ({
  ThreadStartedDivider: () => <div data-test-subj="threadStartedDivider" />,
}));
jest.mock('./items/thread_created_event', () => ({
  ThreadCreatedEvent: ({
    event,
    summary,
    isSummaryLoading,
  }: {
    event: { data: { conversation_id: string } };
    summary?: { title: string };
    isSummaryLoading?: boolean;
  }) => (
    <div
      data-test-subj="threadCreatedEvent"
      data-thread-id={event.data.conversation_id}
      data-summary-title={summary?.title ?? ''}
      data-summary-loading={String(Boolean(isSummaryLoading))}
    />
  ),
}));
jest.mock('./items/attachment_event', () => ({
  AttachmentEvent: () => <div data-test-subj="attachmentEvent" />,
}));
jest.mock('./items/custom_event', () => ({
  CustomEvent: ({ isStreaming }: { isStreaming?: boolean }) => (
    <div data-test-subj="customEvent" data-streaming={String(isStreaming)} />
  ),
}));
jest.mock('./agent_turn', () => ({
  AgentTurn: ({
    isResuming,
    conversationAttachments,
    parentConversationId,
  }: {
    isResuming?: boolean;
    conversationAttachments?: Array<{ id: string }>;
    parentConversationId?: string;
  }) => (
    <div
      data-test-subj="agentTurn"
      data-resuming={String(isResuming)}
      data-parent-conversation-id={parentConversationId ?? ''}
      data-attachments={conversationAttachments?.map((attachment) => attachment.id).join(',') ?? ''}
    />
  ),
}));

const renderTimeline = (ui: React.ReactElement) => render(ui, { wrapper: EuiProvider });

describe('Timeline', () => {
  it('marks each item with its key so the scroll anchor can find it', () => {
    const items: TimelineItem[] = [
      { kind: 'userMessage', key: 'round-1::user_message', event: createUserMessageEvent() },
      {
        kind: 'agentTurn',
        key: 'round-1::execution',
        status: 'completed',
        startedAt: '2025-01-01T00:00:10.000Z',
        steps: [],
      },
      createAttachmentItem({ key: 'attachment-added-1' }),
      createCustomEventItem({ key: 'custom-event-1' }),
    ];

    const { container } = renderTimeline(<Timeline items={items} />);

    expect(
      Array.from(container.querySelectorAll('[data-timeline-item-key]')).map((el) =>
        el.getAttribute('data-timeline-item-key')
      )
    ).toEqual([
      'round-1::user_message',
      'round-1::execution',
      'attachment-added-1',
      'custom-event-1',
    ]);
    expect(screen.getByTestId('attachmentEvent')).toBeInTheDocument();
    expect(screen.getByTestId('customEvent')).toBeInTheDocument();
  });

  it('passes the streaming state to custom events', () => {
    renderTimeline(<Timeline items={[createCustomEventItem()]} isStreaming />);

    expect(screen.getByTestId('customEvent')).toHaveAttribute('data-streaming', 'true');
  });

  describe('resume loading', () => {
    const message = (id: string): TimelineItem => ({
      kind: 'userMessage',
      key: id,
      event: createUserMessageEvent({ id, created_at: '2025-01-01T09:00:00.000Z' }),
    });
    const turn = (key: string): TimelineItem => ({
      kind: 'agentTurn',
      key,
      status: 'completed',
      startedAt: '2025-01-01T09:00:10.000Z',
      steps: [],
    });

    const resumingFlags = () =>
      screen.getAllByTestId('agentTurn').map((el) => el.getAttribute('data-resuming'));

    it('marks only the last turn as resuming while a resume is in flight', () => {
      renderTimeline(
        <Timeline items={[message('u1'), turn('t1'), message('u2'), turn('t2')]} isResuming />
      );

      expect(resumingFlags()).toEqual(['false', 'true']);
    });

    it('marks no turn as resuming otherwise', () => {
      renderTimeline(<Timeline items={[message('u1'), turn('t1'), message('u2'), turn('t2')]} />);

      expect(resumingFlags()).toEqual(['false', 'false']);
    });

    it('still marks the last turn when an inline attachment follows it', () => {
      renderTimeline(
        <Timeline
          items={[message('u1'), turn('t1'), createAttachmentItem({ key: 'a1' })]}
          isResuming
        />
      );

      expect(resumingFlags()).toEqual(['true']);
    });
  });

  describe('thread started marker', () => {
    const threadStarted: TimelineItem = {
      kind: 'threadStarted',
      key: 'thread-started-1',
      event: {
        id: 'thread-started-1',
        type: TimelineEventType.threadStarted,
        created_at: '2025-01-01T09:00:00.000Z',
        actor: { type: EventActorType.user, id: 'user-1' },
        data: {},
      },
    };

    it('replaces the date divider, so the marker is the first thing on the page', () => {
      const { container } = renderTimeline(
        <Timeline
          items={[
            threadStarted,
            {
              kind: 'userMessage',
              key: 'u1',
              event: createUserMessageEvent({ id: 'u1', created_at: '2025-01-01T10:00:00.000Z' }),
            },
          ]}
        />
      );

      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
      const children = Array.from(container.querySelector('.euiFlexGroup')!.children);
      expect(children.map((el) => el.getAttribute('data-timeline-item-key'))).toEqual([
        'thread-started-1',
        'u1',
      ]);
      expect(screen.getByTestId('threadStartedDivider')).toBeInTheDocument();
    });

    it('still draws a divider for a later day', () => {
      renderTimeline(
        <Timeline
          items={[
            threadStarted,
            {
              kind: 'userMessage',
              key: 'u1',
              event: createUserMessageEvent({ id: 'u1', created_at: '2025-01-03T10:00:00.000Z' }),
            },
          ]}
        />
      );

      expect(screen.getAllByRole('separator')).toHaveLength(1);
    });

    it('renders the parent reference response above the divider without a date divider and puts the first thread message below', () => {
      const parentTurn: TimelineItem = {
        kind: 'agentTurn',
        key: 'parent-exec',
        status: 'completed',
        startedAt: '2024-12-31T10:00:00.000Z',
        steps: [],
        isParentReference: true,
      };
      const { container } = renderTimeline(
        <Timeline
          items={[
            parentTurn,
            threadStarted,
            {
              kind: 'userMessage',
              key: 'u1',
              event: createUserMessageEvent({ id: 'u1', created_at: '2025-01-01T10:00:00.000Z' }),
            },
          ]}
          isResuming
          conversationAttachments={[createVersionedAttachment({ id: 'thread-att' })]}
          parentConversationId="parent-1"
          parentConversationAttachments={[createVersionedAttachment({ id: 'parent-att' })]}
        />
      );

      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
      const children = Array.from(container.querySelector('.euiFlexGroup')!.children);
      expect(children.map((element) => element.getAttribute('data-timeline-item-key'))).toEqual([
        'parent-exec',
        'thread-started-1',
        'u1',
      ]);
      const renderedParentTurn = screen.getByTestId('agentTurn');
      expect(renderedParentTurn).toHaveAttribute('data-resuming', 'false');
      expect(renderedParentTurn).toHaveAttribute('data-parent-conversation-id', 'parent-1');
      expect(renderedParentTurn).toHaveAttribute('data-attachments', 'parent-att');
    });
  });

  describe('thread created card', () => {
    it('renders the card for its thread without a date divider of its own', () => {
      const { container } = renderTimeline(
        <Timeline
          items={[
            {
              kind: 'userMessage',
              key: 'u1',
              event: createUserMessageEvent({ id: 'u1', created_at: '2025-01-01T09:00:00.000Z' }),
            },
            {
              kind: 'threadCreated',
              key: 'thread-created-1',
              event: createThreadCreatedEvent({ created_at: '2025-01-02T09:00:00.000Z' }),
            },
          ]}
        />
      );

      const children = Array.from(container.querySelector('.euiFlexGroup')!.children);
      expect(
        children.map((el) =>
          el.getAttribute('role') === 'separator'
            ? 'divider'
            : el.getAttribute('data-timeline-item-key')
        )
      ).toEqual(['u1', 'thread-created-1']);
      expect(screen.getByTestId('threadCreatedEvent')).toHaveAttribute(
        'data-thread-id',
        'thread-1'
      );
    });

    it('passes the matching thread summary and loading flag to the card', () => {
      const summary = createThreadSummary({ id: 'thread-1', title: 'Log spike' });
      renderTimeline(
        <Timeline
          items={[
            {
              kind: 'threadCreated',
              key: 'thread-created-1',
              event: createThreadCreatedEvent(),
            },
          ]}
          threadSummaries={new Map([[summary.id, summary]])}
          isThreadSummariesLoading={false}
        />
      );

      const card = screen.getByTestId('threadCreatedEvent');
      expect(card).toHaveAttribute('data-summary-title', 'Log spike');
      expect(card).toHaveAttribute('data-summary-loading', 'false');
    });
  });

  describe('date dividers', () => {
    const message = (id: string, createdAt: string): TimelineItem => ({
      kind: 'userMessage',
      key: id,
      event: createUserMessageEvent({ id, created_at: createdAt }),
    });
    const turn = (key: string, startedAt: string): TimelineItem => ({
      kind: 'agentTurn',
      key,
      status: 'completed',
      startedAt,
      steps: [],
    });

    it('draws no divider for items on the same day', () => {
      renderTimeline(
        <Timeline
          items={[
            message('u1', '2025-01-01T09:00:00.000Z'),
            turn('t1', '2025-01-01T09:00:10.000Z'),
            message('u2', '2025-01-01T17:00:00.000Z'),
          ]}
        />
      );

      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('draws a divider above the first item of each new day', () => {
      const { container } = renderTimeline(
        <Timeline
          items={[
            message('u1', '2025-01-01T09:00:00.000Z'),
            turn('t1', '2025-01-01T09:00:10.000Z'),
            message('u2', '2025-01-03T09:00:00.000Z'),
            turn('t2', '2025-01-03T09:00:10.000Z'),
          ]}
        />
      );

      const children = Array.from(container.querySelector('.euiFlexGroup')!.children);
      const kinds = children.map((el) =>
        el.getAttribute('role') === 'separator'
          ? 'divider'
          : el.getAttribute('data-timeline-item-key')
      );
      expect(kinds).toEqual(['u1', 't1', 'divider', 'u2', 't2']);
    });

    it('labels a message sent now as today', () => {
      renderTimeline(
        <Timeline
          items={[
            message('u1', '2025-01-01T09:00:00.000Z'),
            message('u2', new Date().toISOString()),
          ]}
        />
      );

      expect(screen.getByRole('separator')).toHaveAttribute('aria-label', 'Today');
    });

    it('draws no divider before a reply or an attachment, even on a new day', () => {
      const attachment = createAttachmentItem({
        key: 'a1',
        event: createAttachmentAddedEvent({ id: 'a1', created_at: '2025-01-02T09:00:00.000Z' }),
      });
      const { container } = renderTimeline(
        <Timeline
          items={[
            message('u1', '2025-01-01T09:00:00.000Z'),
            attachment,
            turn('t1', '2025-01-03T09:00:00.000Z'),
          ]}
        />
      );

      const children = Array.from(container.querySelector('.euiFlexGroup')!.children);
      const kinds = children.map((el) =>
        el.getAttribute('role') === 'separator'
          ? 'divider'
          : el.getAttribute('data-timeline-item-key')
      );
      expect(kinds).toEqual(['u1', 'a1', 't1']);
    });

    it('compares a message with the previous person message, not with the replies between', () => {
      renderTimeline(
        <Timeline
          items={[
            message('u1', '2025-01-01T09:00:00.000Z'),
            turn('t1', '2025-01-02T09:00:00.000Z'),
            message('u2', '2025-01-01T17:00:00.000Z'),
          ]}
        />
      );

      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });
  });
});
