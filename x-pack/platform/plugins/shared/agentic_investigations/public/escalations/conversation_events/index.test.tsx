/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { applicationServiceMock } from '@kbn/core/public/mocks';
import {
  ESCALATION_ATTACHMENTS_SYNCED_EVENT_TYPE,
  ESCALATION_CREATED_FROM_INVESTIGATION_EVENT_TYPE,
  ESCALATION_INVESTIGATION_LINKED_EVENT_TYPE,
} from '../../../common/escalations/conversation_events';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import { createOpenInChat } from '../../hooks/use_open_in_chat';
import { createEscalationConversationEventUiDefinitions } from '.';

jest.mock('@kbn/agent-builder-plugin/public', () => ({ AGENTBUILDER_APP_ID: 'agent_builder' }));

const createDefinitions = () => {
  const application = applicationServiceMock.createStartContract();
  application.getUrlForApp.mockImplementation((appId, { path } = {}) => `/app/${appId}${path}`);
  const openChat = jest.fn();
  const agentBuilder = { openChat } as unknown as AgentBuilderPluginStart;
  const definitions = createEscalationConversationEventUiDefinitions({
    openInChat: createOpenInChat({ application, agentBuilder }),
  });
  return { application, openChat, definitions };
};

const setup = (index: 0 | 1 | 2, data: object) => {
  const { application, openChat, definitions } = createDefinitions();
  const definition = definitions[index];
  const event = { id: 'e1', type: definition.type, data } as never;
  const ctx = { conversationId: 'esc-1' };
  render(<I18nProvider>{definition.render(event, ctx)}</I18nProvider>);
  return { application, openChat, definition };
};

const data = { investigation_id: 'inv 1', title: 'Phishing', agent_id: 'agent-1' };

describe('escalation conversation event UI definitions', () => {
  it('renders the "created from" text with a link to the investigation conversation', () => {
    setup(0, data);

    expect(screen.getByTestId('escalationCreatedFromInvestigationEvent')).toHaveTextContent(
      'New escalation created from Phishing'
    );
    expect(screen.getByTestId('escalationEventInvestigationLink')).toHaveAttribute(
      'href',
      '/app/agent_builder/agents/agent-1/conversations/inv%201?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('renders the "linked" text', () => {
    setup(1, data);

    expect(screen.getByTestId('escalationInvestigationLinkedEvent')).toHaveTextContent(
      'Phishing has been linked to this escalation'
    );
  });

  it('falls back to the agent-less conversation route', () => {
    setup(1, { investigation_id: 'inv-1', title: 'Phishing' });

    expect(screen.getByTestId('escalationEventInvestigationLink')).toHaveAttribute(
      'href',
      '/app/agent_builder/conversations/inv-1?openConversationDetails=true&sidebarCollapsed=true'
    );
  });

  it('opens the investigation in the sidebar on a plain click', () => {
    const { application, openChat } = setup(0, data);

    fireEvent.click(screen.getByTestId('escalationEventInvestigationLink'));

    expect(openChat).toHaveBeenCalledWith({ conversationId: 'inv 1' });
    expect(application.navigateToApp).not.toHaveBeenCalled();
  });

  it('leaves modified clicks to the browser', () => {
    const { openChat } = setup(0, data);

    fireEvent.click(screen.getByTestId('escalationEventInvestigationLink'), { metaKey: true });

    expect(openChat).not.toHaveBeenCalled();
  });

  it('renders how many attachments were synced from the investigation', () => {
    setup(2, { ...data, attachment_ids: ['inv 1:a', 'inv 1:b'] });

    expect(screen.getByTestId('escalationAttachmentsSyncedEvent')).toHaveTextContent(
      '2 attachments were synced from Phishing'
    );
    expect(screen.getByTestId('escalationEventInvestigationLink')).toBeInTheDocument();
  });

  it('uses the singular for one synced attachment', () => {
    setup(2, { ...data, attachment_ids: ['inv 1:a'] });

    expect(screen.getByTestId('escalationAttachmentsSyncedEvent')).toHaveTextContent(
      '1 attachment was synced from Phishing'
    );
  });

  it('registers all types with a header', () => {
    const {
      definitions: [a, b, c],
    } = createDefinitions();

    expect([a.type, b.type, c.type]).toEqual([
      ESCALATION_CREATED_FROM_INVESTIGATION_EVENT_TYPE,
      ESCALATION_INVESTIGATION_LINKED_EVENT_TYPE,
      ESCALATION_ATTACHMENTS_SYNCED_EVENT_TYPE,
    ]);
    expect(a.getHeader?.({} as never, { conversationId: 'x' })?.icon).toBeDefined();
  });
});
