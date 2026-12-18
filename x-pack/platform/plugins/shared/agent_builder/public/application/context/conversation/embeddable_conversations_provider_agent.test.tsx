/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import type { AgentBuilderInternalService } from '../../../services/types';
import { storageKeys } from '../../storage_keys';
import { useConversationContext } from './conversation_context';
import { EmbeddableConversationsProvider } from './embeddable_conversations_provider';

// The agent hooks stay real here. Only parts unrelated to the agent choice are mocked.
jest.mock('./conversation_change_notifier', () => ({ ConversationChangeNotifier: () => null }));
jest.mock('./use_conversation_actions', () => ({ useConversationActions: () => ({}) }));
jest.mock('../../utils/refresh_lists_on_agent_changes', () => ({
  refreshListsOnAgentChanges: () => ({ unsubscribe: jest.fn() }),
}));

const AgentIdConsumer = () => <div>{`agent:${useConversationContext().agentId}`}</div>;

describe('EmbeddableConversationsProvider agent choice with the real hooks', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('gives an admin the space default when only another space has a last used agent', async () => {
    localStorage.setItem(storageKeys.getAgentIdKey('default'), JSON.stringify('elastic-ai-agent'));

    const coreStart = coreMock.createStart();
    const adminCoreStart = {
      ...coreStart,
      application: {
        ...coreStart.application,
        capabilities: {
          ...coreStart.application.capabilities,
          agentBuilder: { manageAgents: true },
        },
      },
    };
    const services = {
      agentService: {
        list: jest.fn().mockResolvedValue([{ id: 'elastic-ai-agent' }, { id: 'team-agent' }]),
      },
      spaceSettingsService: {
        get: jest.fn().mockResolvedValue({ default_agent_id: 'team-agent' }),
      },
      conversationsService: { get: jest.fn() },
      eventsService: {},
      startDependencies: {
        spaces: { getActiveSpace: jest.fn().mockResolvedValue({ id: 'team-space' }) },
      },
    } as unknown as AgentBuilderInternalService;

    render(
      <EmbeddableConversationsProvider
        coreStart={adminCoreStart}
        services={services}
        ariaLabelledBy="test-chat"
        newConversation
      >
        <AgentIdConsumer />
      </EmbeddableConversationsProvider>
    );

    expect(await screen.findByText('agent:team-agent')).toBeInTheDocument();
  });
});
