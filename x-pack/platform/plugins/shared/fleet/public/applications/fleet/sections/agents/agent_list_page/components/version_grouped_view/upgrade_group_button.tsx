/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import type { MinorVersionGroup, PatchVersionGroup } from '../../utils/group_agent_versions';
import { buildUpgradeKuery } from '../../utils/group_agent_versions';

/** What the upgrade modal needs to upgrade the agents of a version group. */
export interface GroupUpgradeRequest {
  /** KQL clause selecting the agents to upgrade, before the filters of the list are added. */
  versionKuery: string;
  agentCount: number;
  /** Identifies the group, to show the progress of the upgrade in it. */
  groupKey: string;
  /** What is upgraded, for example `9.1.x`. */
  label: string;
}

/**
 * "Upgrade N agents" button of a version group. It is shown for groups that have agents behind
 * the latest version, and only to users who can upgrade agents.
 */
export const UpgradeGroupButton: React.FC<{
  group: MinorVersionGroup | PatchVersionGroup;
  /** Identifies the group in the tracked upgrades. */
  groupKey: string;
  size: 's' | 'xs';
  /** An upgrade of this group, or of a part of it, is already going. */
  isDisabled?: boolean;
  onUpgrade?: (request: GroupUpgradeRequest) => void;
}> = ({ group, groupKey, size, isDisabled = false, onUpgrade }) => {
  if (!onUpgrade || group.behindTotal === 0) {
    return null;
  }

  const button = (
    <EuiButton
      size={size}
      isDisabled={isDisabled}
      data-test-subj={`agentVersionUpgrade-${group.key}`}
      onClick={() =>
        onUpgrade({
          versionKuery: buildUpgradeKuery(group),
          agentCount: group.behindTotal,
          groupKey,
          label: group.label,
        })
      }
    >
      <FormattedMessage
        id="xpack.fleet.agentList.versionView.upgradeGroup"
        defaultMessage="Upgrade {count, plural, one {# agent} other {# agents}}"
        values={{ count: group.behindTotal }}
      />
    </EuiButton>
  );

  return isDisabled ? (
    <EuiToolTip
      content={i18n.translate('xpack.fleet.agentList.versionView.upgradeInProgressTooltip', {
        defaultMessage: 'An upgrade is already in progress for these agents',
      })}
    >
      {button}
    </EuiToolTip>
  ) : (
    button
  );
};
