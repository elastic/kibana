/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import {
  DASHBOARD_ATTACHMENT_TYPE,
  GENERAL_CASES_OWNER,
  SECURITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_SOLUTION_OWNER,
} from '../../../../common/constants';
import type { RegisteredUnifiedAttachmentType } from '../../../client/attachment_framework/types';
import { getChatHref, getSupportedChatAttachmentCounts } from './helpers';

describe('getChatHref', () => {
  it('returns undefined when conversationId is missing', () => {
    const { application } = coreMock.createStart();

    expect(getChatHref({ application, conversationId: undefined })).toBeUndefined();
    expect(getChatHref({ application, conversationId: '' })).toBeUndefined();
    expect(application.getUrlForApp).not.toHaveBeenCalled();
  });

  it('builds an agent-scoped conversation URL with the details flyout query params', () => {
    const { application } = coreMock.createStart();
    application.getUrlForApp.mockImplementation((appId, { path } = {}) => `/app/${appId}${path}`);

    const href = getChatHref({
      application,
      conversationId: 'conv-1',
      agentId: 'elastic-ai-agent',
    });

    expect(application.getUrlForApp).toHaveBeenCalledWith('agent_builder', {
      path: '/agents/elastic-ai-agent/conversations/conv-1?openConversationDetails=true&sidebarCollapsed=true',
    });
    expect(href).toBe(
      '/app/agent_builder/agents/elastic-ai-agent/conversations/conv-1?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('falls back to the agent-less conversation route with the details flyout query params when agentId is omitted', () => {
    const { application } = coreMock.createStart();
    application.getUrlForApp.mockImplementation((appId, { path } = {}) => `/app/${appId}${path}`);

    const href = getChatHref({
      application,
      conversationId: 'conv-2',
    });

    expect(application.getUrlForApp).toHaveBeenCalledWith('agent_builder', {
      path: '/conversations/conv-2?openConversationDetails=true&sidebarCollapsed=true',
    });
    expect(href).toBe(
      '/app/agent_builder/conversations/conv-2?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('encodes special characters in agentId and conversationId', () => {
    const { application } = coreMock.createStart();
    application.getUrlForApp.mockImplementation((appId, { path } = {}) => `/app/${appId}${path}`);

    const href = getChatHref({
      application,
      conversationId: 'conv 1/2',
      agentId: 'agent 1',
    });

    expect(href).toBe(
      '/app/agent_builder/agents/agent%201/conversations/conv%201%2F2?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('returns undefined when getUrlForApp throws', () => {
    const { application } = coreMock.createStart();
    application.getUrlForApp.mockImplementation(() => {
      throw new Error('App not registered');
    });

    expect(getChatHref({ application, conversationId: 'conv-1' })).toBeUndefined();
  });
});

describe('getSupportedChatAttachmentCounts', () => {
  const registeredTypes: RegisteredUnifiedAttachmentType[] = [
    {
      id: DASHBOARD_ATTACHMENT_TYPE,
      getLabel: () => 'Dashboards',
      getCountLabel: ({ count }: { count: number }) =>
        `${count} ${count === 1 ? 'dashboard' : 'dashboards'}`,
      chatAttachmentPreview: {
        agentBuilderTypes: ['platform.dashboard.dashboard_state'],
        iconType: 'dashboardApp',
        order: 50,
      },
    } as unknown as RegisteredUnifiedAttachmentType,
    {
      id: SECURITY_ALERT_ATTACHMENT_TYPE,
      getLabel: () => 'Alerts',
      getCountLabel: ({ count }: { count: number }) =>
        `${count} ${count === 1 ? 'alert' : 'alerts'}`,
      chatAttachmentPreview: {
        agentBuilderTypes: ['security.alert', 'investigation_subject'],
        iconType: 'warning',
        isDanger: true,
        order: 10,
      },
    } as unknown as RegisteredUnifiedAttachmentType,
  ];

  it('counts registered attachments allowed for the case owner in preview order', () => {
    const badges = getSupportedChatAttachmentCounts({
      attachments: [
        { id: '1', type: 'platform.dashboard.dashboard_state' },
        { id: '2', type: 'security.alert' },
        { id: '3', type: 'investigation_subject' },
        { id: '4', type: 'screen_context' },
      ],
      registeredTypes,
      owner: SECURITY_SOLUTION_OWNER,
    });

    expect(badges).toEqual([
      {
        attachmentTypeId: SECURITY_ALERT_ATTACHMENT_TYPE,
        count: 2,
        label: '2 alerts',
        iconType: 'warning',
        isDanger: true,
      },
      {
        attachmentTypeId: DASHBOARD_ATTACHMENT_TYPE,
        count: 1,
        label: '1 dashboard',
        iconType: 'dashboardApp',
        isDanger: undefined,
      },
    ]);
  });

  it('omits attachment types disallowed for the case owner', () => {
    const badges = getSupportedChatAttachmentCounts({
      attachments: [
        { id: '1', type: 'platform.dashboard.dashboard_state' },
        { id: '2', type: 'security.alert' },
      ],
      registeredTypes,
      owner: GENERAL_CASES_OWNER,
    });

    expect(badges).toEqual([
      {
        attachmentTypeId: DASHBOARD_ATTACHMENT_TYPE,
        count: 1,
        label: '1 dashboard',
        iconType: 'dashboardApp',
        isDanger: undefined,
      },
    ]);
  });
});
