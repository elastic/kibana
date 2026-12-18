/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedDate, FormattedMessage, FormattedTime } from '@kbn/i18n-react';

import type { TrackedUpgradeState } from '../../hooks/use_tracked_upgrades';
import type { UpgradePhase } from '../../utils/upgrade_progress';

const BADGE_COLOR: Record<UpgradePhase, string> = {
  starting: 'primary',
  scheduled: 'primary',
  inProgress: 'primary',
  complete: 'success',
  completeWithFailures: 'warning',
  failed: 'danger',
  expired: 'warning',
  cancelled: 'hollow',
};

const Summary: React.FC<{ state: TrackedUpgradeState }> = ({ state }) => {
  const { upgrade, progress } = state;
  const values = {
    version: upgrade.targetVersion,
    upgraded: progress.upgraded,
    total: progress.total,
    failed: progress.failed,
  };

  switch (progress.phase) {
    case 'starting':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.starting"
          defaultMessage="Starting upgrade to {version}"
          values={values}
        />
      );
    case 'scheduled':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.scheduled"
          defaultMessage="Upgrade to {version} scheduled for {date}, {time}"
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
          id="xpack.fleet.agentList.versionView.upgradeBadge.inProgress"
          defaultMessage="Upgrading to {version} · {upgraded} of {total}"
          values={values}
        />
      );
    case 'complete':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.complete"
          defaultMessage="Upgraded to {version} · {upgraded} of {total}"
          values={values}
        />
      );
    case 'completeWithFailures':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.completeWithFailures"
          defaultMessage="Upgrade to {version} finished · {upgraded} of {total}"
          values={values}
        />
      );
    case 'failed':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.failed"
          defaultMessage="Upgrade to {version} failed"
          values={values}
        />
      );
    case 'expired':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.expired"
          defaultMessage="Upgrade to {version} expired · {upgraded} of {total}"
          values={values}
        />
      );
    case 'cancelled':
      return (
        <FormattedMessage
          id="xpack.fleet.agentList.versionView.upgradeBadge.cancelled"
          defaultMessage="Upgrade to {version} cancelled"
          values={values}
        />
      );
  }
};

/**
 * Where an upgrade started from a version group stands, in a badge that sits with the actions of the
 * group. Clicking it opens the agent activity, where the details are. Once the upgrade is over its
 * icon dismisses it.
 */
export const UpgradeProgressBadge: React.FC<{
  state: TrackedUpgradeState;
  onDismiss: () => void;
  onViewActivity?: () => void;
  /** Names the group, for a badge shown away from it. */
  showLabel?: boolean;
}> = ({ state, onDismiss, onViewActivity, showLabel = false }) => {
  const { progress, upgrade } = state;
  const dismissLabel = i18n.translate('xpack.fleet.agentList.versionView.upgradeBadge.dismiss', {
    defaultMessage: 'Dismiss',
  });
  const activityLabel = i18n.translate('xpack.fleet.agentList.versionView.upgradeBadge.activity', {
    defaultMessage: 'View in agent activity',
  });
  const color = progress.failed > 0 && progress.isActive ? 'warning' : BADGE_COLOR[progress.phase];

  const badgeProps = {
    color,
    'data-test-subj': `agentVersionUpgradeProgress-${state.groupKey}`,
    ...(onViewActivity ? { onClick: onViewActivity, onClickAriaLabel: activityLabel } : {}),
    // While the upgrade goes on there is nothing to dismiss: the icon only says so
    ...(progress.isActive
      ? { iconType: 'refresh' }
      : {
          iconType: 'cross',
          iconOnClick: onDismiss,
          iconOnClickAriaLabel: dismissLabel,
        }),
  };

  return (
    <EuiBadge {...(badgeProps as React.ComponentProps<typeof EuiBadge>)}>
      {showLabel && <>{upgrade.label}: </>}
      <Summary state={state} />
      {progress.failed > 0 && (
        <>
          {' · '}
          <FormattedMessage
            id="xpack.fleet.agentList.versionView.upgradeBadge.failedCount"
            defaultMessage="{count} failed"
            values={{ count: progress.failed }}
          />
        </>
      )}
    </EuiBadge>
  );
};
