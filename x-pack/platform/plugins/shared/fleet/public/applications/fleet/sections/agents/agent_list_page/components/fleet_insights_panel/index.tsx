/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonRectangle,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import type { AgentPolicy } from '../../../../../types';
import { useIsRollbackEnabled } from '../../hooks/use_is_rollback_enabled';
import { useAgentInsights } from '../../hooks/use_agent_insights';
import type { InsightAction, InsightTileId } from '../../utils/insight_signals';

import { INSIGHT_TILE_GROUPS } from '../../utils/insight_signals';

import { BADGE_COLOR, getInsightTileLabel, INSIGHT_TILE_COLOR, InsightTile } from './insight_tile';
import { ResetFiltersTile } from './reset_filters_tile';

const GROUPS_CSS = { display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 16 } as const;

// Each group keeps its tiles together under its name, and is only as wide as they are
const getGroupCss =
  () =>
  ({ euiTheme }: UseEuiTheme) => ({
    // As wide as its tiles, narrower when the row has no room for it
    flex: '0 1 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: euiTheme.size.s,
    padding: euiTheme.size.m,
    border: `1px solid ${euiTheme.colors.borderBaseSubdued}`,
    borderRadius: euiTheme.size.base,
  });

const getTilesCss = (tileCount: number) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(${tileCount}, minmax(0, 175px))`,
  gap: 12,
});

/** The name of each group of tiles, in the order of `INSIGHT_TILE_GROUPS`. */
const GROUP_LABELS = [
  i18n.translate('xpack.fleet.agentList.insights.statusGroup', { defaultMessage: 'Status' }),
  i18n.translate('xpack.fleet.agentList.insights.policiesGroup', { defaultMessage: 'Policies' }),
  i18n.translate('xpack.fleet.agentList.insights.upgradesGroup', { defaultMessage: 'Upgrades' }),
];

/**
 * The agents matching the search and filters of the list, by status, and what is worth a look in
 * them: upgrade problems, agents behind the latest version and agents out of sync with their
 * policy. The counts by status do not follow the Status filter, so that a status can be picked
 * from them. Tiles without anything to show are left out. It can be collapsed to a line of badges.
 */
export const FleetInsightsPanel: React.FC<{
  kuery?: string;
  /** The search and filters of the list but the Status filter, which the counts by status ignore. */
  statusFreeKuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  agentPolicies: AgentPolicy[];
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  onAction: (action: InsightAction, tileId: InsightTileId) => void;
  /** The tile whose action is applied to the list. */
  selectedTileId?: InsightTileId;
  /** Whether a search or filter is applied to the list: there is then something to reset. */
  isUsingFilter: boolean;
  onResetFilters: () => void;
}> = ({
  kuery,
  statusFreeKuery,
  showInactive,
  showAgentless,
  agentPolicies,
  isCollapsed,
  onToggleCollapsed,
  onAction,
  selectedTileId,
  isUsingFilter,
  onResetFilters,
}) => {
  const isRollbackEnabled = useIsRollbackEnabled();
  const { tiles, enrolledAgents, isLoading, isError } = useAgentInsights({
    kuery,
    statusFreeKuery,
    showInactive,
    showAgentless,
    agentPolicies,
    isRollbackEnabled,
  });

  // The insights are a help: when they cannot be loaded, the page goes on without them
  if (isError) {
    return null;
  }

  // The index of a group is its place among all the groups, whichever of them are left
  const tileGroups = INSIGHT_TILE_GROUPS.map((ids, index) => ({
    index,
    tiles: tiles.filter((tile) => ids.includes(tile.id)),
  })).filter((group) => group.tiles.length > 0);

  const resetLabel = i18n.translate('xpack.fleet.agentList.insights.resetFilters', {
    defaultMessage: 'Reset search and filters',
  });

  const toggleLabel = isCollapsed
    ? i18n.translate('xpack.fleet.agentList.insights.expand', {
        defaultMessage: 'Expand fleet insights',
      })
    : i18n.translate('xpack.fleet.agentList.insights.collapse', {
        defaultMessage: 'Collapse fleet insights',
      });

  return (
    <section
      aria-label={i18n.translate('xpack.fleet.agentList.insights.title', {
        defaultMessage: 'Fleet insights',
      })}
      data-test-subj="fleetInsightsPanel"
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj="fleetInsightsSummary">
            {!isLoading && enrolledAgents === 0 && (
              <FormattedMessage
                id="xpack.fleet.agentList.insights.noAgents"
                defaultMessage="No agent matches the search and filters"
              />
            )}
          </EuiText>
        </EuiFlexItem>
        {isCollapsed &&
          tiles
            .filter((tile) => tile.id !== 'enrolled')
            .map((tile) => (
              <EuiFlexItem grow={false} key={tile.id}>
                <EuiBadge
                  color={BADGE_COLOR[INSIGHT_TILE_COLOR[tile.id]]}
                  data-test-subj={`fleetInsightBadge-${tile.id}`}
                  onClick={() => onAction(tile.action, tile.id)}
                  isSelected={tile.id === selectedTileId}
                  onClickAriaLabel={getInsightTileLabel(tile)}
                >
                  {tile.count.toLocaleString()} {getInsightTileLabel(tile).toLowerCase()}
                </EuiBadge>
              </EuiFlexItem>
            ))}
        <EuiFlexItem grow={false} css={{ marginLeft: 'auto' }}>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            {/* The big button of the tiles is not there when they are collapsed */}
            {isCollapsed && isUsingFilter && (
              <EuiFlexItem grow={false}>
                <EuiToolTip content={resetLabel} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="cross"
                    color="primary"
                    size="s"
                    data-test-subj="fleetInsightsResetFiltersCompact"
                    aria-label={resetLabel}
                    onClick={onResetFilters}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiToolTip content={toggleLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType={isCollapsed ? 'chevronSingleDown' : 'chevronSingleUp'}
                  color="text"
                  size="s"
                  data-test-subj="fleetInsightsToggle"
                  aria-label={toggleLabel}
                  aria-expanded={!isCollapsed}
                  onClick={onToggleCollapsed}
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      {!isCollapsed && (isLoading || tiles.length > 0 || isUsingFilter) && (
        <>
          <EuiSpacer size="s" />
          <div css={GROUPS_CSS} data-test-subj="fleetInsightsTiles">
            {isLoading ? (
              <div css={getGroupCss()}>
                <div css={getTilesCss(6)}>
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <EuiSkeletonRectangle
                      key={index}
                      isLoading
                      width="100%"
                      height={132}
                      borderRadius="m"
                      data-test-subj="fleetInsightsLoading"
                    />
                  ))}
                </div>
              </div>
            ) : (
              tileGroups.map(({ index, tiles: groupTiles }) => (
                <div
                  key={index}
                  css={getGroupCss()}
                  data-test-subj={`fleetInsightsTileGroup-${index}`}
                >
                  <EuiText size="xs" color="subdued">
                    <strong>{GROUP_LABELS[index]}</strong>
                  </EuiText>
                  <div css={getTilesCss(groupTiles.length)}>
                    {groupTiles.map((tile) => (
                      <InsightTile
                        key={tile.id}
                        tile={tile}
                        onClick={() => onAction(tile.action, tile.id)}
                        isSelected={tile.id === selectedTileId}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
            {!isLoading && isUsingFilter && <ResetFiltersTile onClick={onResetFilters} />}
          </div>
        </>
      )}
    </section>
  );
};
