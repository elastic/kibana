/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAvatar,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';

import { LONG_OFFLINE_DAYS } from '../../utils/insight_signals';
import type { InsightTile as InsightTileModel, InsightTileId } from '../../utils/insight_signals';

/**
 * The colour of each tile, which means something: green for what is fine, yellow for what needs a
 * look, red for what failed, blue for what can be done. The icon of the tile and the badge of the
 * collapsed panel both use it.
 */
export const INSIGHT_TILE_COLOR = {
  healthy: 'success',
  unhealthy: 'warning',
  upgradeProblems: 'danger',
  upgradeAvailable: 'primary',
  outOfSync: 'warning',
  offline: 'warning',
} as const satisfies Record<InsightTileId, 'success' | 'warning' | 'danger' | 'primary'>;

export const getInsightTileLabel = (tile: InsightTileModel): string => {
  switch (tile.id) {
    case 'healthy':
      return i18n.translate('xpack.fleet.agentList.insights.healthyLabel', {
        defaultMessage: 'Healthy',
      });
    case 'unhealthy':
      return i18n.translate('xpack.fleet.agentList.insights.unhealthyLabel', {
        defaultMessage: 'Unhealthy',
      });
    case 'upgradeProblems':
      return i18n.translate('xpack.fleet.agentList.insights.upgradeProblemsLabel', {
        defaultMessage: 'Upgrade problems',
      });
    case 'upgradeAvailable':
      return i18n.translate('xpack.fleet.agentList.insights.upgradeAvailableLabel', {
        defaultMessage: 'Upgrade available',
      });
    case 'outOfSync':
      return i18n.translate('xpack.fleet.agentList.insights.outOfSyncLabel', {
        defaultMessage: 'Out of sync',
      });
    case 'offline':
      return i18n.translate('xpack.fleet.agentList.insights.offlineLabel', {
        defaultMessage: 'Offline over {days} days',
        values: { days: LONG_OFFLINE_DAYS },
      });
  }
};

/** Share of the agents, in percent. A few agents among many show as under 1, not as 0. */
const formatPercent = (count: number, total: number): string => {
  if (total <= 0) return '0';
  const percent = (count / total) * 100;
  return percent > 0 && percent < 1 ? '<1' : String(Math.round(percent));
};

const TileSubtext: React.FC<{ tile: InsightTileModel }> = ({ tile }) => {
  switch (tile.id) {
    case 'healthy':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.healthySubtext"
          defaultMessage="{percent}% of the agents"
          values={{ percent: formatPercent(tile.count, tile.total) }}
        />
      );
    case 'unhealthy':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.unhealthySubtext"
          defaultMessage="{percent}% of the agents · error or degraded"
          values={{ percent: formatPercent(tile.count, tile.total) }}
        />
      );
    case 'upgradeProblems': {
      const parts = [
        tile.failedUpgrades > 0 &&
          i18n.translate('xpack.fleet.agentList.insights.failedUpgradesCount', {
            defaultMessage: '{count} failed',
            values: { count: tile.failedUpgrades },
          }),
        tile.stuckUpgrades > 0 &&
          i18n.translate('xpack.fleet.agentList.insights.stuckUpgradesCount', {
            defaultMessage: '{count} stuck updating',
            values: { count: tile.stuckUpgrades },
          }),
      ].filter(Boolean);
      return <>{parts.join(' · ')}</>;
    }
    case 'upgradeAvailable': {
      const versions = i18n.translate('xpack.fleet.agentList.insights.upgradeAvailableVersions', {
        defaultMessage: '{count, plural, one {on 1 minor version} other {across # minor versions}}',
        values: { count: tile.versions },
      });
      return (
        <>
          {tile.oldestVersion
            ? i18n.translate('xpack.fleet.agentList.insights.upgradeAvailableWithOldest', {
                defaultMessage: '{versions}, oldest {oldest}',
                values: { versions, oldest: tile.oldestVersion },
              })
            : versions}
        </>
      );
    }
    case 'outOfSync':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.outOfSyncSubtext"
          defaultMessage="not on the latest policy revision"
        />
      );
    case 'offline':
      return tile.oldestCheckin ? (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.offlineSubtext"
          defaultMessage="oldest last seen {when}"
          values={{ when: <FormattedRelative value={new Date(tile.oldestCheckin)} /> }}
        />
      ) : (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.offlineSubtextNoDate"
          defaultMessage="no check-in for over {days} days"
          values={{ days: LONG_OFFLINE_DAYS }}
        />
      );
  }
};

/** A number that needs attention, with what it is made of. Clicking it lists the agents. */
export const InsightTile: React.FC<{
  tile: InsightTileModel;
  onClick: (tile: InsightTileModel) => void;
}> = ({ tile, onClick }) => {
  const { euiTheme } = useEuiTheme();
  const label = getInsightTileLabel(tile);

  const background = {
    success: euiTheme.colors.backgroundLightSuccess,
    warning: euiTheme.colors.backgroundLightWarning,
    danger: euiTheme.colors.backgroundLightDanger,
    primary: euiTheme.colors.backgroundLightPrimary,
  }[INSIGHT_TILE_COLOR[tile.id]];
  const icon = {
    healthy: 'checkCircle',
    unhealthy: 'warning',
    upgradeProblems: 'error',
    upgradeAvailable: 'refresh',
    outOfSync: 'merge',
    offline: 'clock',
  }[tile.id];
  const appearance = { icon, background };

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      onClick={() => onClick(tile)}
      aria-label={label}
      data-test-subj={`fleetInsightTile-${tile.id}`}
    >
      <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{label}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiAvatar
                type="space"
                name={label}
                size="l"
                iconType={appearance.icon}
                iconColor={euiTheme.colors.textParagraph}
                color={appearance.background}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiTitle size="l">
                <p data-test-subj={`fleetInsightTileCount-${tile.id}`}>
                  {tile.count.toLocaleString()}
                </p>
              </EuiTitle>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued" data-test-subj={`fleetInsightTileSubtext-${tile.id}`}>
            <TileSubtext tile={tile} />
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
