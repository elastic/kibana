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
import type { InsightTile as InsightTileModel } from '../../utils/insight_signals';

export const getInsightTileLabel = (tile: InsightTileModel): string => {
  switch (tile.id) {
    case 'issues':
      return i18n.translate('xpack.fleet.agentList.insights.issuesLabel', {
        defaultMessage: 'Issues',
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
    case 'fleetServer':
      return i18n.translate('xpack.fleet.agentList.insights.fleetServerLabel', {
        defaultMessage: 'Fleet Server',
      });
  }
};

const TileSubtext: React.FC<{ tile: InsightTileModel }> = ({ tile }) => {
  switch (tile.id) {
    case 'issues': {
      const parts = [
        tile.unhealthy > 0 &&
          i18n.translate('xpack.fleet.agentList.insights.unhealthyCount', {
            defaultMessage: '{count} unhealthy',
            values: { count: tile.unhealthy },
          }),
        tile.failedUpgrades > 0 &&
          i18n.translate('xpack.fleet.agentList.insights.failedUpgradesCount', {
            defaultMessage: '{count, plural, one {# failed upgrade} other {# failed upgrades}}',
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
    case 'fleetServer':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.fleetServerSubtext"
          defaultMessage="{online} of {total} online"
          values={{ online: tile.online, total: tile.total }}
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

  const appearance = {
    issues: { icon: 'warning', background: euiTheme.colors.backgroundLightDanger },
    upgradeAvailable: { icon: 'refresh', background: euiTheme.colors.backgroundLightWarning },
    outOfSync: { icon: 'merge', background: euiTheme.colors.backgroundLightSuccess },
    offline: { icon: 'clock', background: euiTheme.colors.backgroundLightPrimary },
    fleetServer: {
      icon: 'server',
      // No Fleet Server online means no agent can check in
      background:
        tile.id === 'fleetServer' && tile.online === 0
          ? euiTheme.colors.backgroundLightDanger
          : euiTheme.colors.backgroundLightWarning,
    },
  }[tile.id];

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
