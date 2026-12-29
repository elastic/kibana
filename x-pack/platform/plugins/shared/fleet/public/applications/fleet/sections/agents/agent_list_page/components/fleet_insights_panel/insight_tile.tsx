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
import { FormattedMessage } from '@kbn/i18n-react';

import type { InsightTile as InsightTileModel, InsightTileId } from '../../utils/insight_signals';

type TileColor = 'success' | 'warning' | 'danger' | 'primary' | 'subdued' | 'neutral';

/**
 * The colour of each tile, which means something. The colours of the agent statuses are the ones
 * Fleet uses everywhere else: green for healthy, yellow for unhealthy, blue for updating, light grey
 * for offline, dark grey for inactive. The other tiles are red for what failed, blue for what can
 * be done and yellow for what needs a look. The icon of the tile and the badge of the collapsed
 * panel both use it.
 */
export const INSIGHT_TILE_COLOR = {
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
} as const satisfies Record<InsightTileId, TileColor>;

/** The colour of a badge for each colour of a tile. */
export const BADGE_COLOR = {
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  primary: 'primary',
  subdued: 'hollow',
  neutral: 'default',
} as const satisfies Record<TileColor, string>;

export const getInsightTileLabel = (tile: InsightTileModel): string => {
  switch (tile.id) {
    case 'enrolled':
      return i18n.translate('xpack.fleet.agentList.insights.enrolledLabel', {
        defaultMessage: 'Enrolled',
      });
    case 'healthy':
      return i18n.translate('xpack.fleet.agentList.insights.healthyLabel', {
        defaultMessage: 'Healthy',
      });
    case 'unhealthy':
      return i18n.translate('xpack.fleet.agentList.insights.unhealthyLabel', {
        defaultMessage: 'Unhealthy',
      });
    case 'offline':
      return i18n.translate('xpack.fleet.agentList.insights.offlineLabel', {
        defaultMessage: 'Offline',
      });
    case 'updating':
      return i18n.translate('xpack.fleet.agentList.insights.updatingLabel', {
        defaultMessage: 'Updating',
      });
    case 'inactive':
      return i18n.translate('xpack.fleet.agentList.insights.inactiveLabel', {
        defaultMessage: 'Inactive',
      });
    case 'upgradeProblems':
      return i18n.translate('xpack.fleet.agentList.insights.upgradeProblemsLabel', {
        defaultMessage: 'Upgrade problems',
      });
    case 'upgradeAvailable':
      return i18n.translate('xpack.fleet.agentList.insights.upgradeAvailableLabel', {
        defaultMessage: 'Upgrade available',
      });
    case 'rollbackAvailable':
      return i18n.translate('xpack.fleet.agentList.insights.rollbackAvailableLabel', {
        defaultMessage: 'Rollback available',
      });
    case 'outOfSync':
      return i18n.translate('xpack.fleet.agentList.insights.outOfSyncLabel', {
        defaultMessage: 'Out of sync',
      });
    case 'userManaged':
      return i18n.translate('xpack.fleet.agentList.insights.userManagedLabel', {
        defaultMessage: 'User managed',
      });
    case 'hosted':
      return i18n.translate('xpack.fleet.agentList.insights.hostedLabel', {
        defaultMessage: 'Hosted',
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
    case 'enrolled':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.enrolledSubtext"
          defaultMessage="all the agents in Fleet"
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
    case 'healthy':
    case 'userManaged':
    case 'hosted':
    case 'offline':
    case 'updating':
    case 'inactive':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.percentSubtext"
          defaultMessage="{percent}% of the agents"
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
        tile.rolledBackUpgrades > 0 &&
          i18n.translate('xpack.fleet.agentList.insights.rolledBackUpgradesCount', {
            defaultMessage: '{count} rolled back',
            values: { count: tile.rolledBackUpgrades },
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
    case 'rollbackAvailable':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.rollbackAvailableSubtext"
          defaultMessage="can go back to the previous version"
        />
      );
    case 'outOfSync':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.insights.outOfSyncSubtext"
          defaultMessage="not on the latest policy revision"
        />
      );
  }
};

const ICON: Record<InsightTileId, string> = {
  enrolled: 'users',
  healthy: 'checkCircle',
  unhealthy: 'warning',
  offline: 'minusCircle',
  updating: 'refresh',
  inactive: 'pause',
  upgradeProblems: 'error',
  upgradeAvailable: 'upload',
  rollbackAvailable: 'undo',
  outOfSync: 'merge',
  userManaged: 'user',
  hosted: 'lock',
};

/** A number to look at, with what it is made of. Clicking it lists the agents. */
export const InsightTile: React.FC<{
  tile: InsightTileModel;
  onClick: (tile: InsightTileModel) => void;
  /** Its action is applied to the list. */
  isSelected?: boolean;
}> = ({ tile, onClick, isSelected = false }) => {
  const { euiTheme } = useEuiTheme();
  const label = getInsightTileLabel(tile);

  const background = {
    success: euiTheme.colors.backgroundLightSuccess,
    warning: euiTheme.colors.backgroundLightWarning,
    danger: euiTheme.colors.backgroundLightDanger,
    primary: euiTheme.colors.backgroundLightPrimary,
    subdued: euiTheme.colors.backgroundBaseSubdued,
    neutral: euiTheme.colors.backgroundLightText,
  }[INSIGHT_TILE_COLOR[tile.id]];

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      onClick={() => onClick(tile)}
      aria-label={label}
      aria-pressed={isSelected}
      css={
        isSelected && {
          borderColor: euiTheme.colors.primary,
          boxShadow: `0 0 0 1px ${euiTheme.colors.primary}`,
        }
      }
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
                iconType={ICON[tile.id]}
                iconColor={euiTheme.colors.textParagraph}
                color={background}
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
