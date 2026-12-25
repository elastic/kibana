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
import {
  ENROLLED_STATUSES,
  ROLLBACK_AVAILABLE_KUERY,
  UPGRADE_PROBLEMS_KUERY,
} from '../../utils/insight_signals';

import { FleetInsightsPanel } from '.';
import { BADGE_COLOR, INSIGHT_TILE_COLOR } from './insight_tile';

jest.mock('../../hooks/use_agent_insights');
jest.mock('../../hooks/use_is_rollback_enabled', () => ({ useIsRollbackEnabled: () => true }));

const mockedUseAgentInsights = jest.mocked(useAgentInsights);

const statusAction = (...statuses: string[]) => ({ type: 'status' as const, statuses });

const allTiles: InsightTile[] = [
  {
    id: 'enrolled',
    count: 283,
    total: 283,
    action: statusAction(...ENROLLED_STATUSES),
  },
  { id: 'healthy', count: 100, total: 283, action: statusAction('healthy') },
  { id: 'unhealthy', count: 72, total: 283, action: statusAction('unhealthy') },
  { id: 'inactive', count: 11, total: 283, action: statusAction('inactive') },
  { id: 'offline', count: 88, total: 283, action: statusAction('offline') },
  {
    id: 'userManaged',
    count: 270,
    total: 283,
    action: { type: 'kuery', kuery: 'not (hosted)' },
  },
  { id: 'outOfSync', count: 17, action: { type: 'kuery', kuery: '(policy)' } },
  { id: 'hosted', count: 13, total: 283, action: { type: 'kuery', kuery: '(hosted)' } },
  {
    id: 'upgradeAvailable',
    count: 440,
    versions: 2,
    oldestVersion: '8.19.x',
    action: { type: 'byVersion', behindLatestOnly: true },
  },
  { id: 'rollbackAvailable', count: 6, action: { type: 'kuery', kuery: ROLLBACK_AVAILABLE_KUERY } },
  { id: 'updating', count: 12, total: 283, action: statusAction('updating') },
  {
    id: 'upgradeProblems',
    count: 9,
    failedUpgrades: 5,
    rolledBackUpgrades: 0,
    stuckUpgrades: 4,
    action: { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
  },
];

const tileById = (id: string) => allTiles.find((tile) => tile.id === id) as InsightTile;

const mockInsights = (overrides: Partial<ReturnType<typeof useAgentInsights>> = {}) =>
  mockedUseAgentInsights.mockReturnValue({
    tiles: allTiles,
    enrolledAgents: 283,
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
      statusFreeKuery: undefined,
      showInactive: false,
      showAgentless: true,
      agentPolicies: [],
      isRollbackEnabled: true,
    });
  });

  it('shows a tile for each status and for what is worth a look, with its number and detail', () => {
    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileCount-enrolled')).toHaveTextContent('283');
    expect(getByTestId('fleetInsightTileSubtext-enrolled')).toHaveTextContent(
      'all the agents in Fleet'
    );
    expect(getByTestId('fleetInsightTileCount-unhealthy')).toHaveTextContent('72');
    expect(getByTestId('fleetInsightTileSubtext-unhealthy')).toHaveTextContent(
      '25% of the agents · error or degraded'
    );
    expect(getByTestId('fleetInsightTileSubtext-offline')).toHaveTextContent('31% of the agents');
    expect(getByTestId('fleetInsightTileCount-updating')).toHaveTextContent('12');
    expect(getByTestId('fleetInsightTileCount-inactive')).toHaveTextContent('11');
    expect(getByTestId('fleetInsightTileCount-upgradeProblems')).toHaveTextContent('9');
    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).toHaveTextContent(
      '5 failed · 4 stuck updating'
    );
    expect(getByTestId('fleetInsightTileCount-upgradeAvailable')).toHaveTextContent('440');
    expect(getByTestId('fleetInsightTileSubtext-upgradeAvailable')).toHaveTextContent(
      'across 2 minor versions, oldest 8.19.x'
    );
    expect(getByTestId('fleetInsightTileCount-rollbackAvailable')).toHaveTextContent('6');
    expect(getByTestId('fleetInsightTileSubtext-rollbackAvailable')).toHaveTextContent(
      'can go back to the previous version'
    );
    expect(getByTestId('fleetInsightTileSubtext-outOfSync')).toHaveTextContent(
      'not on the latest policy revision'
    );
  });

  it('only shows the kinds of upgrade problems that are not zero', () => {
    mockInsights({
      tiles: [
        { ...tileById('upgradeProblems'), stuckUpgrades: 0, failedUpgrades: 1 } as InsightTile,
      ],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).toHaveTextContent('1 failed');
    expect(getByTestId('fleetInsightTileSubtext-upgradeProblems')).not.toHaveTextContent('stuck');
  });

  it('describes a single minor version in the singular', () => {
    mockInsights({
      tiles: [
        { ...tileById('upgradeAvailable'), versions: 1, oldestVersion: undefined } as InsightTile,
      ],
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

    expect(onAction).toHaveBeenNthCalledWith(
      1,
      { type: 'byVersion', behindLatestOnly: true },
      'upgradeAvailable'
    );
    expect(onAction).toHaveBeenNthCalledWith(
      2,
      { type: 'kuery', kuery: UPGRADE_PROBLEMS_KUERY },
      'upgradeProblems'
    );
    expect(onAction).toHaveBeenNthCalledWith(3, statusAction('unhealthy'), 'unhealthy');
  });

  it('shows the enrolled agents first, then the healthy ones with their share of all the agents', () => {
    const { getByTestId, getAllByTestId } = render();

    expect(getByTestId('fleetInsightTileCount-healthy')).toHaveTextContent('100');
    expect(getByTestId('fleetInsightTileSubtext-healthy')).toHaveTextContent('35% of the agents');
    expect(
      getAllByTestId(/^fleetInsightTile-/).map((tile) => tile.getAttribute('data-test-subj'))
    ).toEqual([
      'fleetInsightTile-enrolled',
      'fleetInsightTile-healthy',
      'fleetInsightTile-unhealthy',
      'fleetInsightTile-inactive',
      'fleetInsightTile-offline',
      'fleetInsightTile-userManaged',
      'fleetInsightTile-outOfSync',
      'fleetInsightTile-hosted',
      'fleetInsightTile-upgradeAvailable',
      'fleetInsightTile-rollbackAvailable',
      'fleetInsightTile-updating',
      'fleetInsightTile-upgradeProblems',
    ]);
  });

  it('shows the share of the agents on the policy tiles', () => {
    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-userManaged')).toHaveTextContent(
      '95% of the agents'
    );
    expect(getByTestId('fleetInsightTileSubtext-hosted')).toHaveTextContent('5% of the agents');
  });

  it('names each group', () => {
    const { getByTestId } = render();

    expect(getByTestId('fleetInsightsTileGroup-0')).toHaveTextContent('Status');
    expect(getByTestId('fleetInsightsTileGroup-1')).toHaveTextContent('Policies');
    expect(getByTestId('fleetInsightsTileGroup-2')).toHaveTextContent('Upgrades');
  });

  it('keeps the name of a group when the group before it is left out', () => {
    mockInsights({ tiles: [tileById('upgradeAvailable')] });

    const { getByTestId, queryByTestId } = render();

    expect(queryByTestId('fleetInsightsTileGroup-0')).not.toBeInTheDocument();
    expect(getByTestId('fleetInsightsTileGroup-2')).toHaveTextContent('Upgrades');
  });

  it('groups the statuses, the policies and the upgrades apart', () => {
    const { getByTestId } = render();

    const has = (group: string, id: string) =>
      getByTestId(`fleetInsightsTileGroup-${group}`).querySelector(
        `[data-test-subj="fleetInsightTile-${id}"]`
      ) !== null;

    expect(has('0', 'offline')).toBe(true);
    expect(has('0', 'outOfSync')).toBe(false);
    expect(has('1', 'outOfSync')).toBe(true);
    expect(has('1', 'userManaged')).toBe(true);
    expect(has('1', 'hosted')).toBe(true);
    expect(has('1', 'upgradeAvailable')).toBe(false);
    expect(has('2', 'upgradeAvailable')).toBe(true);
    expect(has('2', 'updating')).toBe(true);
    expect(has('2', 'upgradeProblems')).toBe(true);
    expect(has('2', 'rollbackAvailable')).toBe(true);
  });

  it('has a single group when only one kind of tile is left', () => {
    mockInsights({ tiles: [tileById('healthy')] });

    const { getByTestId, queryByTestId } = render();

    expect(getByTestId('fleetInsightsTileGroup-0')).toBeInTheDocument();
    expect(queryByTestId('fleetInsightsTileGroup-1')).not.toBeInTheDocument();
  });

  it('lists the enrolled agents from the enrolled tile', () => {
    const { getByTestId, onAction } = render();

    fireEvent.click(getByTestId('fleetInsightTile-enrolled'));

    expect(onAction).toHaveBeenCalledWith(statusAction(...ENROLLED_STATUSES), 'enrolled');
  });

  it('shows the share of the unhealthy agents, as for the healthy ones', () => {
    mockInsights({
      tiles: [{ id: 'unhealthy', count: 72, total: 283, action: statusAction('unhealthy') }],
    });

    const { getByTestId } = render();

    expect(getByTestId('fleetInsightTileSubtext-unhealthy')).toHaveTextContent(
      '25% of the agents · error or degraded'
    );
  });

  it('shows a share under 1 percent as under 1, not as 0', () => {
    mockInsights({
      tiles: [{ id: 'unhealthy', count: 2, total: 1000, action: statusAction('unhealthy') }],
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
      mockInsights({ tiles: [], enrolledAgents: 0 });

      const { getByTestId } = render({ isUsingFilter: true });

      expect(getByTestId('fleetInsightsResetFilters')).toBeInTheDocument();
    });

    it('says that no agent matches when the filters leave none', () => {
      mockInsights({ tiles: [], enrolledAgents: 0 });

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

  it('has no summary when there are agents', () => {
    const { getByTestId } = render();

    expect(getByTestId('fleetInsightsSummary')).toBeEmptyDOMElement();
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
      enrolled: 'primary',
      healthy: 'success',
      unhealthy: 'warning',
      offline: 'subdued',
      updating: 'primary',
      inactive: 'neutral',
      upgradeProblems: 'danger',
      upgradeAvailable: 'primary',
      rollbackAvailable: 'neutral',
      outOfSync: 'warning',
      userManaged: 'neutral',
      hosted: 'neutral',
    });
    expect(BADGE_COLOR.success).toBe('success');
  });

  describe('when collapsed', () => {
    it('shows a badge for each tile instead of the tiles', () => {
      const { getByTestId, queryByTestId } = render({ isCollapsed: true });

      expect(queryByTestId('fleetInsightTile-unhealthy')).not.toBeInTheDocument();
      // The enrolled agents are all the others together: no badge for them
      expect(queryByTestId('fleetInsightBadge-enrolled')).not.toBeInTheDocument();
      expect(getByTestId('fleetInsightBadge-healthy')).toHaveTextContent('100 healthy');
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

      expect(onAction).toHaveBeenCalledWith(
        { type: 'byVersion', behindLatestOnly: true },
        'upgradeAvailable'
      );
    });
  });

  it('marks the selected tile', () => {
    const { getByTestId } = render({ selectedTileId: 'upgradeProblems' });

    expect(getByTestId('fleetInsightTile-upgradeProblems')).toHaveAttribute('aria-pressed', 'true');
    expect(getByTestId('fleetInsightTile-healthy')).toHaveAttribute('aria-pressed', 'false');
  });

  it('asks to collapse and expand', () => {
    const { getByTestId, onToggleCollapsed } = render();

    expect(getByTestId('fleetInsightsToggle')).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(getByTestId('fleetInsightsToggle'));

    expect(onToggleCollapsed).toHaveBeenCalled();
  });
});
