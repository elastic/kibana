/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { getChatHref } from './helpers';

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
