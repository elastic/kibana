/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { EuiDragDropContext, EuiDroppable, EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { MemoryRouter } from '@kbn/shared-ux-router';
import { ConversationRoundStatus, type Thread } from '@kbn/agent-builder-common';
import type { ListConversationsResponseItem } from '../../../../../../../common/http_api/conversations';
import { useIsThreadsEnabled } from '../../../../../hooks/threads/use_is_threads_enabled';
import { DraggableConversationItem } from './draggable_conversation_item';

const mockActiveStreams = new Set<string>();

jest.mock('../../../../../context/streaming/streaming_context', () => ({
  useStreamingContext: () => ({
    activeStreams: mockActiveStreams,
  }),
}));

jest.mock('../../../../../hooks/threads/use_is_threads_enabled', () => ({
  useIsThreadsEnabled: jest.fn(),
}));

jest.mock('../../../../../hooks/use_conversation_list_mutations', () => ({
  useConversationListMutations: () => ({
    deleteConversation: jest.fn(),
    renameConversation: jest.fn(),
    markAsRead: jest.fn(),
    markAsUnread: jest.fn(),
    markAsPinned: jest.fn(),
    markAsUnpinned: jest.fn(),
  }),
}));

jest.mock('../../../../../hooks/use_toasts', () => ({
  useToasts: () => ({ addSuccessToast: jest.fn(), addErrorToast: jest.fn() }),
}));

const mockUseIsThreadsEnabled = jest.mocked(useIsThreadsEnabled);

const buildThread = (id: string, title: string, overrides: Partial<Thread> = {}): Thread => ({
  id,
  user: { id: 'u-1', username: 'kim' },
  title,
  created_at: '2026-01-02T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  read: true,
  permissions: {
    rename: true,
    delete: false,
    update_access_control: false,
    feedback: true,
  },
  ...overrides,
});

const buildParentConversation = (
  threads: Thread[] = [],
  overrides: Partial<ListConversationsResponseItem> = {}
): ListConversationsResponseItem => ({
  id: 'parent-1',
  agent_id: 'agent-1',
  user: { id: 'u-1', username: 'kim' },
  title: 'Parent chat',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  read: true,
  permissions: { rename: true, delete: true, update_access_control: true, feedback: true },
  threads: { results: threads, total: threads.length },
  ...overrides,
});

const buildItemElement = ({
  conversation,
  isActive = false,
  routeConversationId,
}: {
  conversation: ListConversationsResponseItem;
  isActive?: boolean;
  routeConversationId?: string;
}) => (
  <EuiProvider>
    <IntlProvider locale="en">
      <MemoryRouter>
        <EuiDragDropContext onDragEnd={jest.fn()}>
          <EuiDroppable droppableId="chats">
            <DraggableConversationItem
              agentId="agent-1"
              conversation={conversation}
              index={0}
              isActive={isActive}
              routeConversationId={routeConversationId}
            />
          </EuiDroppable>
        </EuiDragDropContext>
      </MemoryRouter>
    </IntlProvider>
  </EuiProvider>
);

const renderItem = (params: {
  conversation: ListConversationsResponseItem;
  isActive?: boolean;
  routeConversationId?: string;
}) => render(buildItemElement(params));

describe('DraggableConversationItem nested threads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveStreams.clear();
    mockUseIsThreadsEnabled.mockReturnValue(true);
  });

  it('starts collapsed by default and toggles threads in newest-first order on chevron click', () => {
    const conversation = buildParentConversation([
      buildThread('thread-newest', 'Newest thread'),
      buildThread('thread-older', 'Older thread'),
    ]);

    renderItem({ conversation, routeConversationId: 'other-conv' });

    expect(
      screen.queryByTestId('agentBuilderSidebarConversationThreads-parent-1')
    ).not.toBeInTheDocument();

    const toggleButton = screen.getByTestId(
      'agentBuilderSidebarConversationToggleThreads-parent-1'
    );
    expect(toggleButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggleButton);

    expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    const threadsContainer = screen.getByTestId('agentBuilderSidebarConversationThreads-parent-1');
    const threadLinks = within(threadsContainer).getAllByRole('link');
    expect(threadLinks.map((link) => link.textContent)).toEqual(['Newest thread', 'Older thread']);
  });

  it('auto-expands when one of its threads is the current route and attaches drag handle only to the parent row', () => {
    const conversation = buildParentConversation([
      buildThread('thread-1', 'Active thread'),
      buildThread('thread-2', 'Other thread'),
    ]);

    renderItem({ conversation, isActive: false, routeConversationId: 'thread-1' });

    expect(
      screen.getByTestId('agentBuilderSidebarConversationThreads-parent-1')
    ).toBeInTheDocument();

    const parentRow = screen.getByTestId('agentBuilderSidebarConversationRow-parent-1');
    const threadRow = screen.getByTestId('agentBuilderSidebarConversationRow-thread-1');
    const dragHandle = parentRow.closest('[data-rfd-drag-handle-draggable-id="parent-1"]');

    expect(dragHandle).not.toBeNull();
    expect(dragHandle).not.toHaveAttribute('role');
    expect(dragHandle).not.toHaveAttribute('tabindex');
    expect(dragHandle).not.toHaveAttribute('aria-describedby');
    expect(threadRow.closest('[data-rfd-drag-handle-draggable-id]')).toBeNull();
  });

  it('does not latch expanded when visiting a parent with no threads and later receiving threads while inactive', () => {
    const emptyParent = buildParentConversation([]);
    const { rerender } = renderItem({
      conversation: emptyParent,
      isActive: true,
      routeConversationId: 'parent-1',
    });

    rerender(
      buildItemElement({
        conversation: emptyParent,
        isActive: false,
        routeConversationId: 'other-conv',
      })
    );

    rerender(
      buildItemElement({
        conversation: buildParentConversation([buildThread('thread-1', 'New thread')]),
        isActive: false,
        routeConversationId: 'other-conv',
      })
    );

    expect(
      screen.queryByTestId('agentBuilderSidebarConversationThreads-parent-1')
    ).not.toBeInTheDocument();
  });

  it('auto-expands when a thread arrives while the parent is active', () => {
    const emptyParent = buildParentConversation([]);
    const { rerender } = renderItem({
      conversation: emptyParent,
      isActive: true,
      routeConversationId: 'parent-1',
    });

    rerender(
      buildItemElement({
        conversation: buildParentConversation([buildThread('thread-1', 'New thread')]),
        isActive: true,
        routeConversationId: 'parent-1',
      })
    );

    expect(
      screen.getByTestId('agentBuilderSidebarConversationThreads-parent-1')
    ).toBeInTheDocument();
  });

  it('rolls up child thread status onto a collapsed parent and stops rolling up when expanded', () => {
    const conversation = buildParentConversation([
      buildThread('thread-1', 'Waiting thread', {
        status: ConversationRoundStatus.awaitingPrompt,
      }),
    ]);

    renderItem({ conversation, routeConversationId: 'other-conv' });

    const parentLink = screen.getByTestId('agentBuilderSidebarConversation-parent-1');
    expect(within(parentLink).getByText('Waiting for input')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('agentBuilderSidebarConversationToggleThreads-parent-1'));

    expect(within(parentLink).queryByText('Waiting for input')).not.toBeInTheDocument();
    const threadLink = screen.getByTestId('agentBuilderSidebarConversation-thread-1');
    expect(within(threadLink).getByText('Waiting for input')).toBeInTheDocument();
  });

  it('shows neither threads nor chevron while agentBuilder:threads is off', () => {
    mockUseIsThreadsEnabled.mockReturnValue(false);
    const conversation = buildParentConversation([buildThread('thread-1', 'Hidden thread')]);

    renderItem({ conversation, isActive: true, routeConversationId: 'parent-1' });

    expect(
      screen.queryByTestId('agentBuilderSidebarConversationToggleThreads-parent-1')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('agentBuilderSidebarConversationThreads-parent-1')
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Hidden thread')).not.toBeInTheDocument();
  });

  it('uses each thread own permissions instead of the parent permissions', () => {
    const conversation = buildParentConversation([
      buildThread('thread-1', 'Read-only thread', {
        permissions: {
          rename: false,
          delete: false,
          update_access_control: false,
          feedback: false,
        },
      }),
    ]);

    renderItem({ conversation, isActive: false, routeConversationId: 'thread-1' });

    fireEvent.click(screen.getByTestId('agentBuilderSidebarConversationMenu-thread-1'));

    expect(
      screen.queryByTestId('agentBuilderSidebarConversationRename-thread-1')
    ).not.toBeInTheDocument();
  });
});
