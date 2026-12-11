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
import type { ConversationPermissions } from '../../../../../common/http_api/conversations';
import {
  useConversationPermissions,
  useConversationReadOnly,
  useConversationTitle,
  useHasPersistedConversation,
} from '../../../hooks/use_conversation';
import { useIsThread } from '../../../hooks/threads/use_thread';
import { EmbeddableConversationTitle } from './embeddable_conversation_title';

jest.mock('../../../hooks/use_conversation', () => ({
  useConversationTitle: jest.fn(),
  useHasPersistedConversation: jest.fn(),
  useConversationPermissions: jest.fn(),
  useConversationReadOnly: jest.fn(),
}));

jest.mock('../../../hooks/threads/use_thread', () => ({
  useIsThread: jest.fn(),
}));

jest.mock('../rename_conversation_modal', () => ({
  RenameConversationModal: () => null,
}));

jest.mock('../delete_conversation_modal', () => ({
  DeleteConversationModal: () => null,
}));

const mockUseConversationTitle = jest.mocked(useConversationTitle);
const mockUseHasPersistedConversation = jest.mocked(useHasPersistedConversation);
const mockUseConversationPermissions = jest.mocked(useConversationPermissions);
const mockUseConversationReadOnly = jest.mocked(useConversationReadOnly);

const renderTitle = ({
  permissions,
  isReadOnly = false,
  isThread = false,
  title = 'My conversation',
}: {
  permissions: Partial<ConversationPermissions>;
  isReadOnly?: boolean;
  isThread?: boolean;
  title?: string;
}) => {
  jest.mocked(useIsThread).mockReturnValue(isThread);
  mockUseConversationTitle.mockReturnValue({ title, isLoading: false });
  mockUseHasPersistedConversation.mockReturnValue(true);
  mockUseConversationPermissions.mockReturnValue({
    rename: false,
    delete: false,
    update_access_control: false,
    feedback: false,
    ...permissions,
  });
  mockUseConversationReadOnly.mockReturnValue({ isReadOnly, isLoading: false });

  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <EmbeddableConversationTitle />
      </IntlProvider>
    </EuiProvider>
  );
};

const openTitleMenu = () =>
  fireEvent.click(screen.getByTestId('agentBuilderConversationTitleButton'));

describe('EmbeddableConversationTitle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('offers rename and delete when both are permitted', () => {
    renderTitle({ permissions: { rename: true, delete: true } });
    openTitleMenu();

    expect(screen.getByTestId('agentBuilderConversationRenameButton')).toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderConversationDeleteButton')).toBeInTheDocument();
  });

  it('offers only the permitted action', () => {
    renderTitle({ permissions: { rename: true, delete: false } });
    openTitleMenu();

    expect(screen.getByTestId('agentBuilderConversationRenameButton')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderConversationDeleteButton')).not.toBeInTheDocument();
  });

  // The menu holds nothing else, so an empty popover would be a dead end.
  it('renders a plain title with no menu when neither action is permitted', () => {
    renderTitle({ permissions: { rename: false, delete: false } });

    expect(screen.queryByTestId('agentBuilderConversationTitleButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderConversationTitle')).toHaveTextContent(
      'My conversation'
    );
  });

  it('shows "New thread" until a thread has a generated title', () => {
    renderTitle({ permissions: {}, isThread: true, title: '' });

    expect(screen.getByTestId('agentBuilderConversationTitle')).toHaveTextContent('New thread');
  });

  it('hides delete on a thread even when the server allows it, while keeping rename', () => {
    renderTitle({ permissions: { rename: true, delete: true }, isThread: true });
    openTitleMenu();

    expect(screen.getByTestId('agentBuilderConversationRenameButton')).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderConversationDeleteButton')).not.toBeInTheDocument();
  });

  it('renders a plain title on a thread when only delete is permitted', () => {
    renderTitle({ permissions: { rename: false, delete: true }, isThread: true });

    expect(screen.queryByTestId('agentBuilderConversationTitleButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('agentBuilderConversationTitle')).toHaveTextContent(
      'My conversation'
    );
  });

  it('renders an icon-only read-only badge for read-only conversations', () => {
    renderTitle({ permissions: { rename: true, delete: true }, isReadOnly: true });

    const badge = screen.getByTestId('agentBuilderEmbeddableConversationReadOnlyBadge');
    expect(badge).toBeInTheDocument();
    expect(badge).not.toHaveAttribute('role', 'button');
    expect(badge).not.toHaveAttribute('tabindex', '0');
    expect(screen.queryByText('Read-Only')).not.toBeInTheDocument();
  });
});
