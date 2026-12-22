/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { MemoryRouter } from '@kbn/shared-ux-router';
import type { ConversationPermissions } from '../../../../../../../common/http_api/conversations';
import { useConversationListMutations } from '../../../../../hooks/use_conversation_list_mutations';
import { ThreadListItemRow } from './thread_list_item_row';

jest.mock('../../../../../hooks/use_conversation_list_mutations', () => ({
  useConversationListMutations: jest.fn(),
}));

jest.mock('../../../../../hooks/use_toasts', () => ({
  useToasts: () => ({ addSuccessToast: jest.fn(), addErrorToast: jest.fn() }),
}));

const mockUseConversationListMutations = jest.mocked(useConversationListMutations);

const threadId = 'thread-1';

const renderThreadRow = ({
  title = 'Thread title',
  read = true,
  permissions = {},
  isLastThread = false,
  openMenu = false,
}: {
  title?: string;
  read?: boolean;
  permissions?: Partial<ConversationPermissions>;
  isLastThread?: boolean;
  openMenu?: boolean;
} = {}) => {
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <MemoryRouter>
          <ThreadListItemRow
            agentId="agent-1"
            conversationId={threadId}
            title={title}
            isActive={false}
            routeConversationId={threadId}
            read={read}
            isLastThread={isLastThread}
            permissions={{
              rename: false,
              delete: false,
              update_access_control: false,
              feedback: false,
              ...permissions,
            }}
          />
        </MemoryRouter>
      </IntlProvider>
    </EuiProvider>
  );

  if (openMenu) {
    fireEvent.click(screen.getByTestId(`agentBuilderSidebarConversationMenu-${threadId}`));
  }
};

describe('ThreadListItemRow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConversationListMutations.mockReturnValue({
      deleteConversation: jest.fn(),
      renameConversation: jest.fn(),
      markAsRead: jest.fn(),
      markAsUnread: jest.fn(),
      markAsPinned: jest.fn(),
      markAsUnpinned: jest.fn(),
    });
  });

  it('shows "New thread" when the thread has no title', () => {
    renderThreadRow({ title: '' });

    expect(screen.getByText('New thread')).toBeInTheDocument();
  });

  it('omits Pin and Delete while keeping Rename and read status when rename is permitted', () => {
    renderThreadRow({
      read: false,
      permissions: { rename: true, delete: false },
      isLastThread: true,
      openMenu: true,
    });

    expect(screen.queryByText('Pin')).not.toBeInTheDocument();
    expect(screen.queryByText('Unpin')).not.toBeInTheDocument();
    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    expect(
      screen.getByTestId(`agentBuilderSidebarConversationRename-${threadId}`)
    ).toBeInTheDocument();
    expect(screen.getByText('Mark as read')).toBeInTheDocument();
  });
});
