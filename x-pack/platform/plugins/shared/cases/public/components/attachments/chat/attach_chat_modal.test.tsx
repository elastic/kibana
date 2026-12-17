/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CoreStart } from '@kbn/core/public';
import { CHAT_ATTACHMENT_TYPE } from '../../../../common/constants/attachments';
import type { CaseUI } from '../../../../common/ui/types';
import { basicCase } from '../../../containers/mock';
import { suggestionUserProfiles } from '../../../containers/user_profiles/api.mock';
import { renderWithTestingProviders } from '../../../common/mock';
import { createStartServicesMock } from '../../../common/lib/kibana/kibana_react.mock';
import { useCreateAttachments } from '../../../containers/use_create_attachments';
import { useRefreshCaseViewPage } from '../../case_view/use_on_refresh_case_view_page';
import { AttachChatModal } from './attach_chat_modal';

jest.mock('../../../containers/use_create_attachments');
const useCreateAttachmentsMock = useCreateAttachments as jest.Mock;

jest.mock('../../case_view/use_on_refresh_case_view_page');

describe('AttachChatModal', () => {
  const user = userEvent.setup();
  const mutateAsync = jest.fn();
  const onClose = jest.fn();
  const refreshCaseViewPageMock = useRefreshCaseViewPage() as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mutateAsync.mockResolvedValue([]);
    useCreateAttachmentsMock.mockReturnValue({
      isLoading: false,
      mutateAsync,
    });
  });

  it('lists conversations, marks already-attached chats, and attaches selected chat', async () => {
    const services = createStartServicesMock();
    jest
      .mocked(services.application.getUrlForApp)
      .mockImplementation((appId, { path } = {}) => `/app/${appId}${path ?? ''}`);
    jest.mocked(services.http.get).mockResolvedValue({
      results: [
        {
          id: 'conv-already',
          title: 'Already linked investigation',
          agent_id: 'alertzero',
          template_id: 'investigation',
          updated_at: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'conv-new',
          title: 'Suspicious lateral movement',
          agent_id: 'alertzero',
          template_id: 'investigation',
          updated_at: '2026-12-02T10:00:00.000Z',
        },
        {
          id: 'conv-general',
          title: 'General chat',
          agent_id: 'elastic-ai-agent',
          updated_at: '2026-12-03T10:00:00.000Z',
        },
      ],
      pagination: { total: 3, page: 1, per_page: 10 },
    });

    const caseWithAttachedChat: CaseUI = {
      ...basicCase,
      comments: [
        {
          id: 'att-1',
          type: CHAT_ATTACHMENT_TYPE,
          owner: basicCase.owner,
          attachmentId: 'conv-already',
          createdAt: '2026-12-01T10:00:00.000Z',
          createdBy: { username: 'elastic' },
          version: '1',
        } as unknown as CaseUI['comments'][number],
      ],
    };

    renderWithTestingProviders(
      <AttachChatModal caseData={caseWithAttachedChat} onClose={onClose} />,
      {
        wrapperProps: { services, coreStart: services as unknown as CoreStart },
      }
    );

    expect(await screen.findByTestId('cases-attach-chat-card-conv-already')).toBeInTheDocument();
    expect(screen.getByTestId('cases-attach-chat-link-conv-already')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/alertzero/conversations/conv-already?openConversationDetails=true&sidebarCollapsed=true'
    );
    expect(screen.getByTestId('cases-attach-chat-link-conv-general')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/elastic-ai-agent/conversations/conv-general?openConversationDetails=true&sidebarCollapsed=true'
    );
    expect(screen.getByTestId('cases-attach-chat-button-conv-already')).toBeDisabled();
    expect(screen.getByTestId('cases-attach-chat-button-conv-already')).toHaveTextContent(
      'Attached'
    );

    const attachBtn = screen.getByTestId('cases-attach-chat-button-conv-new');
    expect(attachBtn).not.toBeDisabled();
    await user.click(attachBtn);

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        caseId: basicCase.id,
        caseOwner: basicCase.owner,
        attachments: [
          {
            type: CHAT_ATTACHMENT_TYPE,
            attachmentId: 'conv-new',
            metadata: {
              title: 'Suspicious lateral movement',
              agentId: 'alertzero',
              templateId: 'investigation',
            },
          },
        ],
      });
    });

    expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Attached chat "Suspicious lateral movement" to case',
      })
    );
    expect(refreshCaseViewPageMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls the Agent Builder conversation search endpoint when searching', async () => {
    const services = createStartServicesMock();
    jest.mocked(services.http.get).mockResolvedValue({
      results: [],
      pagination: { total: 0, page: 1, per_page: 10 },
    });

    renderWithTestingProviders(<AttachChatModal caseData={basicCase} onClose={onClose} />, {
      wrapperProps: { services },
    });

    expect(await screen.findByTestId('cases-attach-chat-empty')).toBeInTheDocument();
    expect(services.http.get).toHaveBeenCalledWith('/api/agent_builder/conversations', {
      query: { page: 1, per_page: 10, sort_order: 'desc' },
    });

    await user.type(screen.getByTestId('cases-attach-chat-search'), 'phishing');

    await waitFor(() => {
      expect(services.http.get).toHaveBeenCalledWith(
        '/internal/agent_builder/conversations/_search',
        {
          query: { query: 'phishing', page: 1, per_page: 10 },
        }
      );
    });
  });

  it('renders assignee avatars (with overflow) and supported attachment counts with Cases icons', async () => {
    const services = createStartServicesMock();
    const fourProfiles = suggestionUserProfiles.slice(0, 4);
    jest.mocked(services.security.userProfiles.bulkGet).mockResolvedValue(fourProfiles);
    jest.mocked(services.http.get).mockResolvedValue({
      results: [
        {
          id: 'conv-rich',
          title: 'Credential dumping investigation',
          agent_id: 'alertzero',
          template_id: 'investigation',
          updated_at: '2026-12-03T10:00:00.000Z',
          metadata: {
            assignees: fourProfiles.map((profile) => profile.uid),
          },
          attachments: [
            { id: 'att-subj', type: 'investigation_subject' },
            { id: 'att-alert', type: 'security.alert' },
            { id: 'att-attack', type: 'security.attack_discovery' },
            { id: 'att-entity-1', type: 'security.entity' },
            { id: 'att-entity-2', type: 'security.entity' },
            { id: 'att-sse', type: 'security.significant_security_event' },
            { id: 'att-dash', type: 'platform.dashboard.dashboard_state' },
            { id: 'att-disc', type: 'discover.session' },
            // Unsupported internal type should be ignored
            { id: 'att-screen', type: 'screen_context' },
          ],
        },
      ],
      pagination: { total: 1, page: 1, per_page: 10 },
    });

    renderWithTestingProviders(<AttachChatModal caseData={basicCase} onClose={onClose} />, {
      wrapperProps: { services },
    });

    const card = await screen.findByTestId('cases-attach-chat-card-conv-rich');

    const typeBadge = within(card).getByTestId('cases-attach-chat-card-type');
    expect(typeBadge).toHaveTextContent('Investigation');

    // Supported attachment counts render with the expected Cases icons.
    const alertsBadge = within(card).getByTestId('cases-attach-chat-card-count-alerts');
    expect(alertsBadge).toHaveTextContent('2');
    expect(alertsBadge).toHaveAttribute('aria-label', '2 alerts');
    expect(alertsBadge).toContainHTML('data-euiicon-type="warning"');

    const attacksBadge = within(card).getByTestId('cases-attach-chat-card-count-attacks');
    expect(attacksBadge).toHaveTextContent('1');
    expect(attacksBadge).toHaveAttribute('aria-label', '1 attack');
    expect(attacksBadge).toContainHTML('data-euiicon-type="bolt"');

    const entitiesBadge = within(card).getByTestId('cases-attach-chat-card-count-entities');
    expect(entitiesBadge).toHaveTextContent('2');
    expect(entitiesBadge).toHaveAttribute('aria-label', '2 entities');
    expect(entitiesBadge).toContainHTML('data-euiicon-type="globe"');

    const eventsBadge = within(card).getByTestId('cases-attach-chat-card-count-events');
    expect(eventsBadge).toHaveTextContent('1');
    expect(eventsBadge).toHaveAttribute('aria-label', '1 event');
    expect(eventsBadge).toContainHTML('data-euiicon-type="bell"');

    const dashboardsBadge = within(card).getByTestId('cases-attach-chat-card-count-dashboards');
    expect(dashboardsBadge).toHaveTextContent('1');
    expect(dashboardsBadge).toHaveAttribute('aria-label', '1 dashboard');
    expect(dashboardsBadge).toContainHTML('data-euiicon-type="dashboardApp"');

    const discoverBadge = within(card).getByTestId('cases-attach-chat-card-count-discoverSessions');
    expect(discoverBadge).toHaveTextContent('1');
    expect(discoverBadge).toHaveAttribute('aria-label', '1 Discover session');
    expect(discoverBadge).toContainHTML('data-euiicon-type="discoverApp"');

    // Assignees render with CaseUserAvatar (max 3 visible + "+1" overflow).
    await waitFor(() => {
      expect(services.security.userProfiles.bulkGet).toHaveBeenCalledWith({
        uids: new Set(fourProfiles.map((profile) => profile.uid)),
        dataPath: 'avatar',
      });
    });

    const assigneesGroup = within(card).getByTestId('cases-attach-chat-card-assignees');
    expect(
      await within(assigneesGroup).findByTestId('case-user-profile-avatar-damaged_raccoon')
    ).toBeInTheDocument();
    expect(
      within(assigneesGroup).getByTestId('case-user-profile-avatar-physical_dinosaur')
    ).toBeInTheDocument();
    expect(
      within(assigneesGroup).getByTestId('case-user-profile-avatar-silly_hare')
    ).toBeInTheDocument();
    expect(
      within(assigneesGroup).getByTestId('cases-attach-chat-card-assignees-overflow')
    ).toHaveTextContent('+1');
  });
});
