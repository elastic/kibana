/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiProgress,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedDate, FormattedMessage, FormattedTime } from '@kbn/i18n-react';

import type { TrackedUpgradeState } from '../../hooks/use_tracked_upgrades';

const PANEL_COLOR = {
  starting: 'primary',
  scheduled: 'primary',
  inProgress: 'primary',
  complete: 'success',
  completeWithFailures: 'warning',
  failed: 'danger',
  expired: 'warning',
  cancelled: 'subdued',
} as const;

const Summary: React.FC<{ state: TrackedUpgradeState }> = ({ state }) => {
  const { upgrade, progress } = state;
  const values = {
    version: <strong>{upgrade.targetVersion}</strong>,
    label: upgrade.label,
    upgraded: progress.upgraded,
    total: progress.total,
    failed: progress.failed,
  };

  switch (progress.phase) {
    case 'starting':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeStarting"
          defaultMessage="Starting the upgrade of {label} to {version}"
          values={values}
        />
      );
    case 'scheduled':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeScheduled"
          defaultMessage="Upgrade of {label} to {version} scheduled for {date} at {time}"
          values={{
            ...values,
            date: <FormattedDate value={progress.scheduledFor} />,
            time: <FormattedTime value={progress.scheduledFor} />,
          }}
        />
      );
    case 'inProgress':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeInProgress"
          defaultMessage="Upgrading to {version}: {upgraded} of {total} agents upgraded"
          values={values}
        />
      );
    case 'complete':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeComplete"
          defaultMessage="Upgrade to {version} complete: {upgraded, plural, one {# agent} other {# agents}} upgraded"
          values={values}
        />
      );
    case 'completeWithFailures':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeCompleteWithFailures"
          defaultMessage="Upgrade to {version} finished: {upgraded} of {total} agents upgraded"
          values={values}
        />
      );
    case 'failed':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeFailed"
          defaultMessage="Upgrade of {label} to {version} failed"
          values={values}
        />
      );
    case 'expired':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeExpired"
          defaultMessage="Upgrade to {version} expired: {upgraded} of {total} agents upgraded"
          values={values}
        />
      );
    case 'cancelled':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeCancelled"
          defaultMessage="Upgrade of {label} to {version} was cancelled"
          values={values}
        />
      );
  }
};

/**
 * Progress of an upgrade started from a version group. It stays until the user dismisses it,
 * once the upgrade has finished.
 */
export const UpgradeProgressStrip: React.FC<{
  state: TrackedUpgradeState;
  onDismiss: () => void;
  onViewActivity?: () => void;
}> = ({ state, onDismiss, onViewActivity }) => {
  const { progress } = state;
  const dismissLabel = i18n.translate('xpack.fleet.agentList.versionView.upgradeDismiss', {
    defaultMessage: 'Dismiss',
  });
  const showBar = progress.phase !== 'scheduled';

  return (
    <EuiPanel
      color={PANEL_COLOR[progress.phase]}
      paddingSize="s"
      hasShadow={false}
      data-test-subj={`agentVersionUpgradeProgress-${state.groupKey}`}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
        <EuiFlexItem>
          <EuiText size="s" data-test-subj="agentVersionUpgradeProgressText">
            <Summary state={state} />
            {progress.failed > 0 && (
              <>
                {' · '}
                <strong>
                  <FormattedMessage
                    id="xpack.fleet.agentList.versionView.upgradeFailedCount"
                    defaultMessage="{count} failed"
                    values={{ count: progress.failed }}
                  />
                </strong>
              </>
            )}
          </EuiText>
        </EuiFlexItem>
        {onViewActivity && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              data-test-subj="agentVersionUpgradeViewActivity"
              onClick={onViewActivity}
            >
              {i18n.translate('xpack.fleet.agentList.versionView.upgradeViewActivity', {
                defaultMessage: 'Agent activity',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        {!progress.isActive && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={dismissLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="cross"
                size="xs"
                color="text"
                data-test-subj="agentVersionUpgradeDismiss"
                aria-label={dismissLabel}
                onClick={onDismiss}
              />
            </EuiToolTip>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {showBar && (
        <EuiProgress
          size="s"
          color={progress.failed > 0 && !progress.isActive ? 'warning' : 'primary'}
          // Without a value the bar is indeterminate: the action is not reported yet
          {...(progress.phase === 'starting' ? {} : { value: progress.percent, max: 100 })}
          aria-label={i18n.translate('xpack.fleet.agentList.versionView.upgradeProgressLabel', {
            defaultMessage: 'Upgrade progress',
          })}
        />
      )}
    </EuiPanel>
  );
};
