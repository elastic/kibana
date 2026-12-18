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
import {
  CHAT_ATTACHMENT_TYPE,
  DASHBOARD_ATTACHMENT_TYPE,
  DISCOVER_SESSION_ATTACHMENT_TYPE,
  MAX_TITLE_LENGTH,
  SECURITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_ATTACK_ATTACHMENT_TYPE,
  SECURITY_ENTITY_ATTACHMENT_TYPE,
  SECURITY_EVENT_ATTACHMENT_TYPE,
  SECURITY_SOLUTION_OWNER,
} from '../../../../common/constants';
import {
  MAX_CHAT_AGENT_ID_LENGTH,
  MAX_CHAT_TEMPLATE_ID_LENGTH,
} from '../../../../common/types/domain/attachment/chat/v2';
import type { CaseUI } from '../../../../common/ui/types';
import { UnifiedAttachmentTypeRegistry } from '../../../client/attachment_framework/unified_attachment_registry';
import type { RegisteredUnifiedAttachmentType } from '../../../client/attachment_framework/types';
import { getDashboardAttachmentType } from '../dashboard';
import { getDiscoverSessionAttachmentType } from '../discover_session';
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
    expect(
      within(screen.getByTestId('cases-attach-chat-card-conv-already')).getByTestId(
        'cases-attach-chat-card-type'
      )
    ).toHaveTextContent('Investigation');
    expect(
      within(screen.getByTestId('cases-attach-chat-card-conv-general')).getByTestId(
        'cases-attach-chat-card-type'
      )
    ).toHaveTextContent('Chat');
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

    const unifiedAttachmentTypeRegistry = new UnifiedAttachmentTypeRegistry();
    unifiedAttachmentTypeRegistry.register(getDashboardAttachmentType());
    unifiedAttachmentTypeRegistry.register(getDiscoverSessionAttachmentType());
    const makePreviewType = (
      id: string,
      label: string,
      getCountLabel: ({ count }: { count: number }) => string,
      chatAttachmentPreview: NonNullable<RegisteredUnifiedAttachmentType['chatAttachmentPreview']>
    ) =>
      ({
        id,
        getLabel: () => label,
        getCountLabel,
        getIcon: () => chatAttachmentPreview.iconType,
        getCreationActivity: () => ({}),
        chatAttachmentPreview,
      }) as unknown as RegisteredUnifiedAttachmentType;
    unifiedAttachmentTypeRegistry.register(
      makePreviewType(
        SECURITY_ALERT_ATTACHMENT_TYPE,
        'Alerts',
        ({ count }) => `${count} ${count === 1 ? 'alert' : 'alerts'}`,
        {
          agentBuilderTypes: ['security.alert', 'security.alerts', 'investigation_subject'],
          iconType: 'warning',
          isDanger: true,
          order: 10,
        }
      )
    );
    unifiedAttachmentTypeRegistry.register(
      makePreviewType(
        SECURITY_ATTACK_ATTACHMENT_TYPE,
        'Attacks',
        ({ count }) => `${count} ${count === 1 ? 'attack' : 'attacks'}`,
        {
          agentBuilderTypes: ['security.attack_discovery'],
          iconType: 'bolt',
          order: 20,
        }
      )
    );
    unifiedAttachmentTypeRegistry.register(
      makePreviewType(
        SECURITY_ENTITY_ATTACHMENT_TYPE,
        'Entities',
        ({ count }) => `${count} ${count === 1 ? 'entity' : 'entities'}`,
        {
          agentBuilderTypes: ['security.entity'],
          iconType: 'globe',
          order: 30,
        }
      )
    );
    unifiedAttachmentTypeRegistry.register(
      makePreviewType(
        SECURITY_EVENT_ATTACHMENT_TYPE,
        'Events',
        ({ count }) => `${count} ${count === 1 ? 'event' : 'events'}`,
        {
          agentBuilderTypes: ['security.significant_security_event'],
          iconType: 'bell',
          order: 40,
        }
      )
    );

    const securityCase: CaseUI = {
      ...basicCase,
      owner: SECURITY_SOLUTION_OWNER,
    };

    renderWithTestingProviders(<AttachChatModal caseData={securityCase} onClose={onClose} />, {
      wrapperProps: { services, unifiedAttachmentTypeRegistry },
    });

    const card = await screen.findByTestId('cases-attach-chat-card-conv-rich');

    const typeBadge = within(card).getByTestId('cases-attach-chat-card-type');
    expect(typeBadge).toHaveTextContent('Investigation');

    // Supported attachment counts render with the expected Cases icons.
    const alertsBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${SECURITY_ALERT_ATTACHMENT_TYPE}`
    );
    expect(alertsBadge).toHaveTextContent('2');
    expect(alertsBadge).toHaveAttribute('aria-label', '2 alerts');
    expect(alertsBadge).toContainHTML('data-euiicon-type="warning"');

    const attacksBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${SECURITY_ATTACK_ATTACHMENT_TYPE}`
    );
    expect(attacksBadge).toHaveTextContent('1');
    expect(attacksBadge).toHaveAttribute('aria-label', '1 attack');
    expect(attacksBadge).toContainHTML('data-euiicon-type="bolt"');

    const entitiesBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${SECURITY_ENTITY_ATTACHMENT_TYPE}`
    );
    expect(entitiesBadge).toHaveTextContent('2');
    expect(entitiesBadge).toHaveAttribute('aria-label', '2 entities');
    expect(entitiesBadge).toContainHTML('data-euiicon-type="globe"');

    const eventsBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${SECURITY_EVENT_ATTACHMENT_TYPE}`
    );
    expect(eventsBadge).toHaveTextContent('1');
    expect(eventsBadge).toHaveAttribute('aria-label', '1 event');
    expect(eventsBadge).toContainHTML('data-euiicon-type="bell"');

    const dashboardsBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${DASHBOARD_ATTACHMENT_TYPE}`
    );
    expect(dashboardsBadge).toHaveTextContent('1');
    expect(dashboardsBadge).toHaveAttribute('aria-label', '1 dashboard');
    expect(dashboardsBadge).toContainHTML('data-euiicon-type="dashboardApp"');

    const discoverBadge = within(card).getByTestId(
      `cases-attach-chat-card-count-${DISCOVER_SESSION_ATTACHMENT_TYPE}`
    );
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

  it('truncates oversized title, agentId, and templateId metadata before attaching', async () => {
    const services = createStartServicesMock();
    jest.mocked(services.http.get).mockResolvedValue({
      results: [
        {
          id: 'conv-long',
          title: 't'.repeat(MAX_TITLE_LENGTH + 40),
          agent_id: 'a'.repeat(MAX_CHAT_AGENT_ID_LENGTH + 20),
          template_id: 'p'.repeat(MAX_CHAT_TEMPLATE_ID_LENGTH + 20),
        },
      ],
      pagination: { total: 1, page: 1, per_page: 10 },
    });

    renderWithTestingProviders(<AttachChatModal caseData={basicCase} onClose={onClose} />, {
      wrapperProps: { services },
    });

    const attachBtn = await screen.findByTestId('cases-attach-chat-button-conv-long');
    await user.click(attachBtn);

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        caseId: basicCase.id,
        caseOwner: basicCase.owner,
        attachments: [
          {
            type: CHAT_ATTACHMENT_TYPE,
            attachmentId: 'conv-long',
            metadata: {
              title: 't'.repeat(MAX_TITLE_LENGTH),
              agentId: 'a'.repeat(MAX_CHAT_AGENT_ID_LENGTH),
              templateId: 'p'.repeat(MAX_CHAT_TEMPLATE_ID_LENGTH),
            },
          },
        ],
      });
    });
  });
});
