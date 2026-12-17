/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import { renderWithTestingProviders } from '../../../common/mock';
import { createStartServicesMock } from '../../../common/lib/kibana/kibana_react.mock';
import { ChatActivityEvent } from './chat_added_event';

describe('ChatActivityEvent', () => {
  it('links to the conversation with the details flyout query params for both investigation and regular chats', () => {
    const services = createStartServicesMock();
    jest
      .mocked(services.application.getUrlForApp)
      .mockImplementation((appId, { path } = {}) => `/app/${appId}${path ?? ''}`);

    renderWithTestingProviders(
      <>
        <ChatActivityEvent
          attachmentId="conv-inv"
          metadata={{
            title: 'Investigation chat',
            agentId: 'alertzero',
            templateId: 'investigation',
          }}
          label="added investigation"
          data-test-subj="cases-chat-event-link-conv-inv"
        />
        <ChatActivityEvent
          attachmentId="conv-regular"
          metadata={{
            title: 'General chat',
            agentId: 'elastic-ai-agent',
          }}
          label="added chat"
          data-test-subj="cases-chat-event-link-conv-regular"
        />
      </>,
      {
        wrapperProps: { services, coreStart: services as unknown as CoreStart },
      }
    );

    expect(screen.getByTestId('cases-chat-event-link-conv-inv')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/alertzero/conversations/conv-inv?openConversationDetails=true&sidebarCollapsed=true'
    );
    expect(screen.getByTestId('cases-chat-event-link-conv-regular')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/elastic-ai-agent/conversations/conv-regular?openConversationDetails=true&sidebarCollapsed=true'
    );
  });
});
