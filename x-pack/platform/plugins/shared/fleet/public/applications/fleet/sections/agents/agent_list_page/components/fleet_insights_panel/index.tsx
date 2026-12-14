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
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import type { AgentPolicy } from '../../../../../types';
import { useAgentInsights } from '../../hooks/use_agent_insights';
import type { InsightAction, InsightTile as InsightTileModel } from '../../utils/insight_signals';

import { getInsightTileLabel, InsightTile } from './insight_tile';

/**
 * What needs attention in the agents matching the search and filters of the list: issues, agents
 * behind the latest version, agents out of sync with their policy and agents offline for long.
 * Tiles without anything to show are left out. It can be collapsed to a line of badges.
 */
export const FleetInsightsPanel: React.FC<{
  kuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  agentPolicies: AgentPolicy[];
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  onAction: (action: InsightAction) => void;
}> = ({
  kuery,
  showInactive,
  showAgentless,
  agentPolicies,
  isCollapsed,
  onToggleCollapsed,
  onAction,
}) => {
  const { tiles, totalAgents, isLoading, isError } = useAgentInsights({
    kuery,
    showInactive,
    showAgentless,
    agentPolicies,
  });

  // The insights are a help: when they cannot be loaded, the page goes on without them
  if (isError) {
    return null;
  }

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
          <EuiTitle size="xxs">
            <h2>
              {i18n.translate('xpack.fleet.agentList.insights.title', {
                defaultMessage: 'Fleet insights',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj="fleetInsightsSummary">
            {!isLoading &&
              (tiles.length > 0 ? (
                <FormattedMessage
                  id="xpack.fleet.agentList.insights.needAttention"
                  defaultMessage="{count, plural, one {# area needs} other {# areas need}} attention"
                  values={{ count: tiles.length }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.fleet.agentList.insights.allGood"
                  defaultMessage="All {count, plural, one {# agent is} other {# agents are}} healthy and up to date"
                  values={{ count: totalAgents }}
                />
              ))}
          </EuiText>
        </EuiFlexItem>
        {isCollapsed &&
          tiles.map((tile) => (
            <EuiFlexItem grow={false} key={tile.id}>
              <EuiBadge
                color="hollow"
                data-test-subj={`fleetInsightBadge-${tile.id}`}
                onClick={() => onAction(tile.action)}
                onClickAriaLabel={getInsightTileLabel(tile)}
              >
                {tile.count.toLocaleString()} {getInsightTileLabel(tile).toLowerCase()}
              </EuiBadge>
            </EuiFlexItem>
          ))}
        <EuiFlexItem grow={false} css={{ marginLeft: 'auto' }}>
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
      {!isCollapsed && (isLoading || tiles.length > 0) && (
        <>
          <EuiSpacer size="s" />
          {/* A grid, so that when the tiles do not fit in one row, the ones that wrap keep the width of the others */}
          <div
            css={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
              gap: 16,
            }}
          >
            {isLoading
              ? [0, 1, 2, 3].map((index) => (
                  <EuiSkeletonRectangle
                    key={index}
                    isLoading
                    width="100%"
                    height={132}
                    borderRadius="m"
                    data-test-subj="fleetInsightsLoading"
                  />
                ))
              : tiles.map((tile: InsightTileModel) => (
                  <InsightTile key={tile.id} tile={tile} onClick={() => onAction(tile.action)} />
                ))}
          </div>
        </>
      )}
    </section>
  );
};
