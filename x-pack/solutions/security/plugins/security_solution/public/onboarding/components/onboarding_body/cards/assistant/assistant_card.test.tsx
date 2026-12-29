/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { ActionConnector } from '@kbn/triggers-actions-ui-plugin/public';
import { GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR } from '@kbn/management-settings-ids';
import { useAssistantContext } from '@kbn/elastic-assistant';
import { useCurrentConversation } from '@kbn/elastic-assistant/impl/assistant/use_current_conversation';
import { useDataStreamApis } from '@kbn/elastic-assistant/impl/assistant/use_data_stream_apis';
import { useConversation } from '@kbn/elastic-assistant/impl/assistant/use_conversation';
import { TestProviders } from '../../../../../common/mock';
import { useStoredAssistantConnectorId } from '../../../hooks/use_stored_state';
import { useOnboardingContext } from '../../../onboarding_context';
import { AssistantCard } from './assistant_card';

jest.mock('@kbn/elastic-assistant', () => ({
  ...jest.requireActual('@kbn/elastic-assistant'),
  useAssistantContext: jest.fn(),
  useAssistantLastConversation: jest.fn().mockReturnValue({ getLastConversation: jest.fn() }),
}));
jest.mock('@kbn/elastic-assistant/impl/assistant/use_current_conversation');
jest.mock('@kbn/elastic-assistant/impl/assistant/use_data_stream_apis');
jest.mock('@kbn/elastic-assistant/impl/assistant/use_conversation');
jest.mock('../../../hooks/use_stored_state', () => ({
  useStoredAssistantConnectorId: jest.fn(),
}));
jest.mock('../../../onboarding_context', () => ({ useOnboardingContext: jest.fn() }));
jest.mock('../common/connectors/connector_cards', () => ({ ConnectorCards: () => null }));

const mockUseAssistantContext = useAssistantContext as jest.Mock;
const mockUseCurrentConversation = useCurrentConversation as jest.Mock;

const connector = (id: string): ActionConnector =>
  ({ id, name: id, actionTypeId: '.gen-ai', isPreconfigured: false }) as ActionConnector;

const first = connector('first');
const second = connector('second');

const renderCard = (connectors: ActionConnector[]) =>
  render(
    <TestProviders>
      <AssistantCard
        setComplete={jest.fn()}
        isCardComplete={jest.fn()}
        setExpandedCardId={jest.fn()}
        checkComplete={jest.fn()}
        isCardAvailable={jest.fn()}
        checkCompleteMetadata={{
          connectors,
          canExecuteConnectors: true,
          canCreateConnectors: true,
          canReadConnectors: true,
        }}
      />
    </TestProviders>
  );

const mockGlobalDefault = (id: string | undefined) =>
  mockUseAssistantContext.mockReturnValue({
    http: {},
    assistantAvailability: { isAssistantEnabled: true },
    settings: {
      client: {
        get: jest.fn((key: string) =>
          key === GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR ? id : undefined
        ),
      },
    },
  });

describe('AssistantCard default connector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useOnboardingContext as jest.Mock).mockReturnValue({ spaceId: 'default' });
    (useStoredAssistantConnectorId as jest.Mock).mockReturnValue([undefined, jest.fn()]);
    (useDataStreamApis as jest.Mock).mockReturnValue({
      allSystemPrompts: [],
      conversations: {},
      isFetchedCurrentUserConversations: false,
      isFetchedPrompts: false,
      refetchCurrentUserConversations: jest.fn(),
    });
    (useConversation as jest.Mock).mockReturnValue({ setApiConfig: jest.fn() });
    mockUseCurrentConversation.mockReturnValue({
      currentConversation: undefined,
      handleOnConversationSelected: jest.fn(),
    });
  });

  it('passes the connector the global default setting points at, even when it is not first in the list', () => {
    mockGlobalDefault('second');

    renderCard([first, second]);

    expect(mockUseCurrentConversation).toHaveBeenCalledWith(
      expect.objectContaining({ defaultConnector: second })
    );
  });

  it('passes the first connector when no global default is set', () => {
    mockGlobalDefault(undefined);

    renderCard([first, second]);

    expect(mockUseCurrentConversation).toHaveBeenCalledWith(
      expect.objectContaining({ defaultConnector: first })
    );
  });
});
