/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useAgentBuilderAvailability } from '../../../../agent_builder/hooks/use_agent_builder_availability';
import { useAssetInventoryAssistant } from './hooks/use_asset_inventory_assistant';
import { GENERIC_ENTITY_FLYOUT_FOOTER_TEST_SUBJ } from './constants';
import { GenericEntityFlyoutFooter } from './footer';

jest.mock('./hooks/use_asset_inventory_assistant');
jest.mock('../../../../agent_builder/hooks/use_agent_builder_availability');

jest.mock('@kbn/elastic-assistant', () => ({
  ...jest.requireActual('@kbn/elastic-assistant'),
  NewChatByTitle: ({ text }: { text: string }) => (
    <div data-test-subj="mockNewChatByTitle">{text}</div>
  ),
}));

jest.mock('../../shared/components/take_action', () => ({
  TakeAction: ({ isDisabled, kqlQuery }: { isDisabled?: boolean; kqlQuery?: string }) => (
    <div
      data-test-subj="mockTakeAction"
      data-disabled={String(!!isDisabled)}
      data-kql-query={kqlQuery}
    />
  ),
}));

const showAssistantOverlay = jest.fn();

const mockAvailability = ({
  showAssistant,
  isAgentChatExperienceEnabled,
}: {
  showAssistant: boolean;
  isAgentChatExperienceEnabled: boolean;
}) => {
  jest.mocked(useAssetInventoryAssistant).mockReturnValue({
    showAssistant,
    showAssistantOverlay,
    promptContextId: 'prompt-context-id',
  });
  jest.mocked(useAgentBuilderAvailability).mockReturnValue({
    isAgentChatExperienceEnabled,
  } as ReturnType<typeof useAgentBuilderAvailability>);
};

const renderFooter = (entityId: string = 'entity-1') =>
  render(
    <TestProviders>
      <GenericEntityFlyoutFooter
        entityId={entityId}
        entityFields={{ 'entity.name': ['name'] }}
        assetCriticalityLevel="high_impact"
      />
    </TestProviders>
  );

describe('<GenericEntityFlyoutFooter />', () => {
  beforeEach(() => jest.clearAllMocks());

  it('passes the entity information to the assistant hook', () => {
    mockAvailability({ showAssistant: false, isAgentChatExperienceEnabled: false });
    renderFooter();

    expect(screen.getByTestId(GENERIC_ENTITY_FLYOUT_FOOTER_TEST_SUBJ)).toBeInTheDocument();
    expect(useAssetInventoryAssistant).toHaveBeenCalledWith({
      entityId: 'entity-1',
      entityFields: { 'entity.name': ['name'] },
      isPreviewMode: false,
      assetCriticalityLevel: 'high_impact',
    });
  });

  it('shows the AI assistant button when the assistant is available and agent chat is off', () => {
    mockAvailability({ showAssistant: true, isAgentChatExperienceEnabled: false });
    renderFooter();

    expect(screen.getByTestId('mockNewChatByTitle')).toBeInTheDocument();
  });

  it('hides the AI assistant button when the assistant is not available', () => {
    mockAvailability({ showAssistant: false, isAgentChatExperienceEnabled: false });
    renderFooter();

    expect(screen.queryByTestId('mockNewChatByTitle')).not.toBeInTheDocument();
  });

  it('hides the AI assistant button when the agent chat experience is enabled', () => {
    mockAvailability({ showAssistant: true, isAgentChatExperienceEnabled: true });
    renderFooter();

    expect(screen.queryByTestId('mockNewChatByTitle')).not.toBeInTheDocument();
  });

  it('enables TakeAction with a query matching the entity and its related documents', () => {
    mockAvailability({ showAssistant: false, isAgentChatExperienceEnabled: false });
    renderFooter();

    const takeAction = screen.getByTestId('mockTakeAction');
    expect(takeAction).toHaveAttribute('data-disabled', 'false');
    expect(takeAction).toHaveAttribute(
      'data-kql-query',
      'entity.id: "entity-1" OR related.entity: "entity-1"'
    );
  });

  it('disables TakeAction when there is no entity id', () => {
    mockAvailability({ showAssistant: false, isAgentChatExperienceEnabled: false });
    renderFooter('');

    expect(screen.getByTestId('mockTakeAction')).toHaveAttribute('data-disabled', 'true');
  });
});
