/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CapabilitiesSection } from './capabilities_section';

const baseProps = {
  skillsCount: 2,
  pluginsCount: 0,
  toolsCount: 2,
  connectorsCount: 0,
  skillsCountLoading: false,
  pluginsCountLoading: false,
  toolsCountLoading: false,
  enableElasticCapabilities: true,
  canEditAgent: true,
  onOpenEditFlyout: jest.fn(),
  onNavigateToSkills: jest.fn(),
  onNavigateToPlugins: jest.fn(),
  onNavigateToTools: jest.fn(),
  onNavigateToConnectors: jest.fn(),
};

describe('CapabilitiesSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders Skills, Plugins, Connectors and Tools cards when experimental features are enabled', () => {
    render(<CapabilitiesSection {...baseProps} isExperimentalFeaturesEnabled={true} />);

    expect(screen.getByTestId('agentOverviewCapabilityCardSkills')).toBeInTheDocument();
    expect(screen.getByTestId('agentOverviewCapabilityCardPlugins')).toBeInTheDocument();
    expect(screen.getByTestId('agentOverviewCapabilityCardConnectors')).toBeInTheDocument();
    expect(screen.getByTestId('agentOverviewCapabilityCardTools')).toBeInTheDocument();
  });

  it('omits the Plugins card when experimental features are disabled', () => {
    render(<CapabilitiesSection {...baseProps} isExperimentalFeaturesEnabled={false} />);

    expect(screen.queryByTestId('agentOverviewCapabilityCardPlugins')).not.toBeInTheDocument();
    expect(screen.getByTestId('agentOverviewCapabilityCardConnectors')).toBeInTheDocument();
  });

  it('fires navigation handlers when non-loading cards are clicked', async () => {
    const user = userEvent.setup();
    render(<CapabilitiesSection {...baseProps} isExperimentalFeaturesEnabled={false} />);

    await user.click(screen.getByTestId('agentOverviewCapabilityCardSkills'));
    expect(baseProps.onNavigateToSkills).toHaveBeenCalled();

    await user.click(screen.getByTestId('agentOverviewCapabilityCardTools'));
    expect(baseProps.onNavigateToTools).toHaveBeenCalled();

    await user.click(screen.getByTestId('agentOverviewCapabilityCardConnectors'));
    expect(baseProps.onNavigateToConnectors).toHaveBeenCalled();
  });

  it('does not navigate from a card whose count is still loading', async () => {
    const user = userEvent.setup();
    render(
      <CapabilitiesSection
        {...baseProps}
        isExperimentalFeaturesEnabled={false}
        skillsCountLoading={true}
      />
    );

    await user.click(screen.getByTestId('agentOverviewCapabilityCardSkills'));
    expect(baseProps.onNavigateToSkills).not.toHaveBeenCalled();
  });

  it('opens the edit flyout from the built-in capabilities badge when the agent is editable', async () => {
    const user = userEvent.setup();
    render(<CapabilitiesSection {...baseProps} isExperimentalFeaturesEnabled={false} />);

    const badge = screen.getByTestId('agentOverviewAutoIncludeBadge');
    expect(badge).toHaveTextContent('Enabled');
    await user.click(badge);
    expect(baseProps.onOpenEditFlyout).toHaveBeenCalledTimes(1);
  });

  it('shows a plain badge and still navigates when the agent is read-only', async () => {
    const user = userEvent.setup();
    render(
      <CapabilitiesSection
        {...baseProps}
        isExperimentalFeaturesEnabled={false}
        canEditAgent={false}
        enableElasticCapabilities={false}
      />
    );

    const badge = screen.getByTestId('agentOverviewAutoIncludeBadge');
    expect(badge).toHaveTextContent('Not set');
    await user.click(badge);
    expect(baseProps.onOpenEditFlyout).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('agentOverviewCapabilityCardSkills'));
    expect(baseProps.onNavigateToSkills).toHaveBeenCalled();
  });
});
