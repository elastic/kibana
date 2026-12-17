/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import type { CaseUI } from '../../../../common/ui/types';
import { basicCase } from '../../../containers/mock';
import { buildCasesPermissions, renderWithTestingProviders } from '../../../common/mock';
import { createStartServicesMock } from '../../../common/lib/kibana/kibana_react.mock';
import { ChatAttachmentsTable } from './chat_attachments_table';

describe('ChatAttachmentsTable', () => {
  const caseWithChats: CaseUI = {
    ...basicCase,
    comments: [
      {
        id: 'att-chat-1',
        type: CHAT_ATTACHMENT_TYPE,
        owner: basicCase.owner,
        attachmentId: 'conv-1',
        metadata: {
          title: 'Suspicious login investigation',
          agentId: 'alertzero',
          templateId: 'investigation',
        },
        createdAt: '2026-12-01T10:00:00.000Z',
        createdBy: { username: 'elastic', fullName: 'Elastic Admin' },
        version: '1',
      } as unknown as CaseUI['comments'][number],
      {
        id: 'att-chat-2',
        type: CHAT_ATTACHMENT_TYPE,
        owner: basicCase.owner,
        attachmentId: 'conv-2',
        metadata: {
          title: 'General triage chat',
          agentId: 'elastic-ai-agent',
        },
        createdAt: '2026-12-02T10:00:00.000Z',
        createdBy: { username: 'elastic', fullName: 'Elastic Admin' },
        version: '1',
      } as unknown as CaseUI['comments'][number],
    ],
  };

  it('renders Title, Type, Date added, and Actions columns without an Attached by column and links chats with details flyout params', () => {
    const services = createStartServicesMock();
    jest
      .mocked(services.application.getUrlForApp)
      .mockImplementation((appId, { path } = {}) => `/app/${appId}${path ?? ''}`);

    renderWithTestingProviders(<ChatAttachmentsTable caseData={caseWithChats} />, {
      wrapperProps: {
        services,
        coreStart: services as unknown as CoreStart,
        permissions: buildCasesPermissions({ delete: true }),
      },
    });

    expect(screen.getByTestId('cases-chat-attachments-table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Title' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Type' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Date added' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Attached by' })).not.toBeInTheDocument();
    expect(screen.queryByText('Elastic Admin')).not.toBeInTheDocument();
    expect(screen.getByText('Suspicious login investigation')).toBeInTheDocument();
    expect(screen.getByText('Investigation')).toBeInTheDocument();
    expect(screen.getByTestId('cases-chat-attachments-table-link-att-chat-1')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/alertzero/conversations/conv-1?openConversationDetails=true&sidebarCollapsed=true'
    );
    expect(screen.getByTestId('cases-chat-attachments-table-link-att-chat-2')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/elastic-ai-agent/conversations/conv-2?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('gives the delete buttons a chat specific test subject', () => {
    renderWithTestingProviders(<ChatAttachmentsTable caseData={caseWithChats} />, {
      wrapperProps: { permissions: buildCasesPermissions({ delete: true }) },
    });

    expect(
      screen.getByTestId('cases-chat-attachments-table-delete-att-chat-1')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('cases-so-attachments-table-delete-att-chat-1')).toBeNull();
  });
});
