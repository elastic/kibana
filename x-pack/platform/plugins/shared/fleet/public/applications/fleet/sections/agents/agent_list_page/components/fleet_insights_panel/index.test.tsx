/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../../../../../../mock';
import { useAgentInsights } from '../../hooks/use_agent_insights';
import type { InsightTile } from '../../utils/insight_signals';
import { FAILED_UPGRADES_KUERY, LONG_OFFLINE_KUERY } from '../../utils/insight_signals';

import { FleetInsightsPanel } from '.';

jest.mock('../../hooks/use_agent_insights');

const mockedUseAgentInsights = jest.mocked(useAgentInsights);

const allTiles: InsightTile[] = [
  {
    id: 'issues',
    count: 27,
    unhealthy: 20,
    failedUpgrades: 3,
    stuckUpgrades: 4,
    action: { type: 'kuery', kuery: FAILED_UPGRADES_KUERY },
  },
  {
    id: 'upgradeAvailable',
    count: 440,
    versions: 2,
    oldestVersion: '8.19.x',
    action: { type: 'byVersion', behindLatestOnly: true },
  },
  { id: 'outOfSync', count: 17, action: { type: 'kuery', kuery: '(policy)' } },
  {
    id: 'offline',
    count: 12,
    oldestCheckin: new Date(Date.now() - 41 * 24 * 60 * 60 * 1000).toISOString(),
    action: { type: 'kuery', kuery: LONG_OFFLINE_KUERY },
  },
];

const fleetServerTile: InsightTile = {
  id: 'fleetServer',
  count: 1,
  online: 2,
  total: 3,
  action: { type: 'kuery', kuery: '(fleet server policies)' },
};

const mockInsights = (overrides: Partial<ReturnType<typeof useAgentInsights>> = {}) =>
  mockedUseAgentInsights.mockReturnValue({
    tiles: allTiles,
    totalAgents: 1240,
    isLoading: false,
    isError: false,
    ...overrides,
  });

const render = (props: Partial<React.ComponentProps<typeof FleetInsightsPanel>> = {}) => {
  const onAction = jest.fn();
  const onToggleCollapsed = jest.fn();
  const result = createFleetTestRendererMock().render(
    <FleetInsightsPanel
      kuery="tags:prod"
      showInactive={false}
      showAgentless={true}
      agentPolicies={[]}
      isCollapsed={false}
      onToggleCollapsed={onToggleCollapsed}
      onAction={onAction}
      {...props}
    />
  );
  return { ...result, onAction, onToggleCollapsed };
};

describe('FleetInsightsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInsights();
  });

  it('loads the insights for the search and filters of the list', () => {
    render();

    expect(mockedUseAgentInsights).toHaveBeenCalledWith({
      kuery: 'tags:prod',
      showInactive: false,
      showAgentless: true,
      agentPolicies: [],
    });
  });

  it('shows a tile for each thing that needs attention, with its number and detail', () => {
    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileCount-issues')).toHaveTextContent('27');
    expect(getByTestId('fleetInsightTileSubtext-issues')).toHaveTextContent(
      '20 unhealthy · 3 failed upgrades · 4 stuck updating'
    );
    expect(getByTestId('fleetInsightTileCount-upgradeAvailable')).toHaveTextContent('440');
    expect(getByTestId('fleetInsightTileSubtext-upgradeAvailable')).toHaveTextContent(
      'across 2 minor versions, oldest 8.19.x'
    );
    expect(getByTestId('fleetInsightTileSubtext-outOfSync')).toHaveTextContent(
      'not on the latest policy revision'
    );
    expect(getByTestId('fleetInsightTileSubtext-offline')).toHaveTextContent('oldest last seen');
    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent('4 areas need attention');
  });

  it('only shows the parts of the issues that are not zero', () => {
    mockInsights({
      tiles: [{ ...allTiles[0], unhealthy: 0, stuckUpgrades: 0, failedUpgrades: 1 } as InsightTile],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-issues')).toHaveTextContent('1 failed upgrade');
    expect(getByTestId('fleetInsightTileSubtext-issues')).not.toHaveTextContent('unhealthy');
  });

  it('describes a single minor version in the singular', () => {
    mockInsights({
      tiles: [{ ...allTiles[1], versions: 1, oldestVersion: undefined } as InsightTile],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-upgradeAvailable')).toHaveTextContent(
      'on 1 minor version'
    );
  });

  it('runs the action of a tile when it is clicked', () => {
    const { getByTestId, onAction } = render();

    fireEvent.click(getByTestId('fleetInsightTile-upgradeAvailable'));
    fireEvent.click(getByTestId('fleetInsightTile-issues'));

    expect(onAction).toHaveBeenNthCalledWith(1, { type: 'byVersion', behindLatestOnly: true });
    expect(onAction).toHaveBeenNthCalledWith(2, { type: 'kuery', kuery: FAILED_UPGRADES_KUERY });
  });

  it('shows how many Fleet Servers are online, and lists them when clicked', () => {
    mockInsights({ tiles: [...allTiles, fleetServerTile] });

    const { getByTestId, onAction } = render();

    expect(getByTestId('fleetInsightTileCount-fleetServer')).toHaveTextContent('1');
    expect(getByTestId('fleetInsightTileSubtext-fleetServer')).toHaveTextContent('2 of 3 online');
    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent('5 areas need attention');

    fireEvent.click(getByTestId('fleetInsightTile-fleetServer'));

    expect(onAction).toHaveBeenCalledWith({ type: 'kuery', kuery: '(fleet server policies)' });
  });

  it('has no tile when nothing needs attention, and says so', () => {
    mockInsights({ tiles: [] });

    const { getByTestId, queryByTestId } = render();

    expect(queryByTestId('fleetInsightTile-issues')).not.toBeInTheDocument();
    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent(
      'All 1,240 agents are healthy and up to date'
    );
  });

  it('shows placeholders for the tiles while loading', () => {
    mockInsights({ tiles: [], isLoading: true });

    const { getAllByTestId, queryByTestId } = render();

    expect(getAllByTestId('fleetInsightsLoading').length).toBeGreaterThan(0);
    expect(queryByTestId('fleetInsightsSummary')).toBeEmptyDOMElement();
  });

  it('shows nothing when the insights cannot be loaded', () => {
    mockInsights({ tiles: [], isError: true });

    const { queryByTestId } = render();

    expect(queryByTestId('fleetInsightsPanel')).not.toBeInTheDocument();
  });

  describe('when collapsed', () => {
    it('shows a badge for each tile instead of the tiles', () => {
      const { getByTestId, queryByTestId } = render({ isCollapsed: true });

      expect(queryByTestId('fleetInsightTile-issues')).not.toBeInTheDocument();
      expect(getByTestId('fleetInsightBadge-issues')).toHaveTextContent('27 issues');
      expect(getByTestId('fleetInsightBadge-upgradeAvailable')).toHaveTextContent(
        '440 upgrade available'
      );
    });

    it('runs the action of a badge when it is clicked', () => {
      const { getByTestId, onAction } = render({ isCollapsed: true });

      fireEvent.click(getByTestId('fleetInsightBadge-upgradeAvailable'));

      expect(onAction).toHaveBeenCalledWith({ type: 'byVersion', behindLatestOnly: true });
    });
  });

  it('asks to collapse and expand', () => {
    const { getByTestId, onToggleCollapsed } = render();

    expect(getByTestId('fleetInsightsToggle')).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(getByTestId('fleetInsightsToggle'));

    expect(onToggleCollapsed).toHaveBeenCalled();
  });
});
