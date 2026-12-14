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
import { LONG_OFFLINE_KUERY, UPGRADE_PROBLEMS_KUERY } from '../../utils/insight_signals';

import { FleetInsightsPanel } from '.';
import { INSIGHT_TILE_COLOR } from './insight_tile';

jest.mock('../../hooks/use_agent_insights');

const mockedUseAgentInsights = jest.mocked(useAgentInsights);

const allTiles: InsightTile[] = [
  { id: 'healthy', count: 100, total: 283, action: { type: 'status', status: 'healthy' } },
  { id: 'unhealthy', count: 72, total: 283, action: { type: 'status', status: 'unhealthy' } },
  {
    id: 'upgradeProblems',
    count: 9,
    failedUpgrades: 5,
    stuckUpgrades: 4,
    action: { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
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
  const onResetFilters = jest.fn();
  const result = createFleetTestRendererMock().render(
    <FleetInsightsPanel
      kuery="tags:prod"
      showInactive={false}
      showAgentless={true}
      agentPolicies={[]}
      isCollapsed={false}
      onToggleCollapsed={onToggleCollapsed}
      onAction={onAction}
      isUsingFilter={true}
      onResetFilters={onResetFilters}
      {...props}
    />
  );
  return { ...result, onAction, onToggleCollapsed, onResetFilters };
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

    expect(getByTestId('fleetInsightTileCount-unhealthy')).toHaveTextContent('72');
    expect(getByTestId('fleetInsightTileSubtext-unhealthy')).toHaveTextContent(
      '25% of the agents · error or degraded'
    );
    expect(getByTestId('fleetInsightTileCount-upgradeProblems')).toHaveTextContent('9');
    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).toHaveTextContent(
      '5 failed · 4 stuck updating'
    );
    expect(getByTestId('fleetInsightTileCount-upgradeAvailable')).toHaveTextContent('440');
    expect(getByTestId('fleetInsightTileSubtext-upgradeAvailable')).toHaveTextContent(
      'across 2 minor versions, oldest 8.19.x'
    );
    expect(getByTestId('fleetInsightTileSubtext-outOfSync')).toHaveTextContent(
      'not on the latest policy revision'
    );
    expect(getByTestId('fleetInsightTileSubtext-offline')).toHaveTextContent('oldest last seen');
    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent('5 areas need attention');
  });

  it('only shows the kinds of upgrade problems that are not zero', () => {
    mockInsights({
      tiles: [{ ...allTiles[2], stuckUpgrades: 0, failedUpgrades: 1 } as InsightTile],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).toHaveTextContent('1 failed');
    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).not.toHaveTextContent('stuck');
  });

  it('describes a single minor version in the singular', () => {
    mockInsights({
      tiles: [{ ...allTiles[3], versions: 1, oldestVersion: undefined } as InsightTile],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-upgradeAvailable')).toHaveTextContent(
      'on 1 minor version'
    );
  });

  it('runs the action of a tile when it is clicked', () => {
    const { getByTestId, onAction } = render();

    fireEvent.click(getByTestId('fleetInsightTile-upgradeAvailable'));
    fireEvent.click(getByTestId('fleetInsightTile-upgradeProblems'));
    fireEvent.click(getByTestId('fleetInsightTile-unhealthy'));

    expect(onAction).toHaveBeenNthCalledWith(1, { type: 'byVersion', behindLatestOnly: true });
    expect(onAction).toHaveBeenNthCalledWith(2, { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY });
    expect(onAction).toHaveBeenNthCalledWith(3, { type: 'status', status: 'unhealthy' });
  });

  it('shows the healthy agents first, with their share of all the agents', () => {
    const { getByTestId, getAllByTestId } = render();

    expect(getByTestId('fleetInsightTileCount-healthy')).toHaveTextContent('100');
    expect(getByTestId('fleetInsightTileSubtext-healthy')).toHaveTextContent('35% of the agents');
    expect(getAllByTestId(/^fleetInsightTile-/)[0]).toHaveAttribute(
      'data-test-subj',
      'fleetInsightTile-healthy'
    );
  });

  it('does not count the healthy agents among the areas that need attention', () => {
    mockInsights({ tiles: [allTiles[0], allTiles[1]] });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent('1 area needs attention');
  });

  it('says everything is fine when only the healthy agents are left', () => {
    mockInsights({ tiles: [allTiles[0]] });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTile-healthy')).toBeInTheDocument();
    expect(getByTestId('fleetInsightsSummary')).toHaveTextContent(
      'All 1,240 agents are healthy and up to date'
    );
  });

  it('shows the share of the unhealthy agents, as for the healthy ones', () => {
    mockInsights({
      tiles: [
        { id: 'unhealthy', count: 72, total: 283, action: { type: 'status', status: 'unhealthy' } },
      ],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-unhealthy')).toHaveTextContent(
      '25% of the agents · error or degraded'
    );
  });

  it('shows a share under 1 percent as under 1, not as 0', () => {
    mockInsights({
      tiles: [
        { id: 'unhealthy', count: 2, total: 1000, action: { type: 'status', status: 'unhealthy' } },
      ],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-unhealthy')).toHaveTextContent('<1% of the agents');
  });

  describe('resetting the filters', () => {
    it('has a big button next to the tiles that resets the search and filters', () => {
      const { getByTestId, onResetFilters } = render({ isUsingFilter: true });

      expect(getByTestId('fleetInsightsResetFilters')).toHaveTextContent('Reset filters');

      fireEvent.click(getByTestId('fleetInsightsResetFilters'));

      expect(onResetFilters).toHaveBeenCalled();
    });

    it('has no button when there is nothing to reset', () => {
      const { queryByTestId } = render({ isUsingFilter: false });

      expect(queryByTestId('fleetInsightsResetFilters')).not.toBeInTheDocument();
      expect(queryByTestId('fleetInsightsResetFiltersCompact')).not.toBeInTheDocument();
    });

    it('keeps the button when filters leave no tile to show', () => {
      mockInsights({ tiles: [], totalAgents: 0 });

      const { getByTestId } = render({ isUsingFilter: true });

      expect(getByTestId('fleetInsightsResetFilters')).toBeInTheDocument();
    });

    it('says that no agent matches when the filters leave none', () => {
      mockInsights({ tiles: [], totalAgents: 0 });

      const { getByTestId } = render({ isUsingFilter: true });

      expect(getByTestId('fleetInsightsSummary')).toHaveTextContent(
        'No agent matches the search and filters'
      );
    });

    it('shows a small icon instead when the panel is collapsed', () => {
      const { getByTestId, queryByTestId, onResetFilters } = render({
        isCollapsed: true,
        isUsingFilter: true,
      });

      expect(queryByTestId('fleetInsightsResetFilters')).not.toBeInTheDocument();

      fireEvent.click(getByTestId('fleetInsightsResetFiltersCompact'));

      expect(onResetFilters).toHaveBeenCalled();
    });
  });

  it('has no tile when nothing needs attention, and says so', () => {
    mockInsights({ tiles: [] });

    const { getByTestId, queryByTestId } = render();

    expect(queryByTestId('fleetInsightTile-unhealthy')).not.toBeInTheDocument();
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

  it('gives each tile the colour that says what it means', () => {
    expect(INSIGHT_TILE_COLOR).toEqual({
      healthy: 'success',
      unhealthy: 'warning',
      upgradeProblems: 'danger',
      upgradeAvailable: 'primary',
      outOfSync: 'warning',
      offline: 'warning',
    });
  });

  describe('when collapsed', () => {
    it('shows a badge for each tile instead of the tiles', () => {
      const { getByTestId, queryByTestId } = render({ isCollapsed: true });

      expect(queryByTestId('fleetInsightTile-unhealthy')).not.toBeInTheDocument();
      // The healthy agents are not a problem: no badge for them
      expect(queryByTestId('fleetInsightBadge-healthy')).not.toBeInTheDocument();
      expect(getByTestId('fleetInsightBadge-unhealthy')).toHaveTextContent('72 unhealthy');
      expect(getByTestId('fleetInsightBadge-upgradeProblems')).toHaveTextContent(
        '9 upgrade problems'
      );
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
