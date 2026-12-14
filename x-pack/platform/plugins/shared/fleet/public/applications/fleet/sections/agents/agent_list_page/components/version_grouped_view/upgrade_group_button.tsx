/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import type { MinorVersionGroup, PatchVersionGroup } from '../../utils/group_agent_versions';
import { buildUpgradeKuery } from '../../utils/group_agent_versions';

/** What the upgrade modal needs to upgrade the agents of a version group. */
export interface GroupUpgradeRequest {
  /** KQL clause selecting the agents to upgrade, before the filters of the list are added. */
  versionKuery: string;
  agentCount: number;
}

/**
 * "Upgrade N agents" button of a version group. It is shown for groups that have agents behind
 * the latest version, and only to users who can upgrade agents.
 */
export const UpgradeGroupButton: React.FC<{
  group: MinorVersionGroup | PatchVersionGroup;
  size: 's' | 'xs';
  onUpgrade?: (request: GroupUpgradeRequest) => void;
}> = ({ group, size, onUpgrade }) => {
  if (!onUpgrade || group.behindTotal === 0) {
    return null;
  }

  return (
    <EuiButton
      size={size}
      data-test-subj={`agentVersionUpgrade-${group.key}`}
      onClick={() =>
        onUpgrade({ versionKuery: buildUpgradeKuery(group), agentCount: group.behindTotal })
      }
    >
      <FormattedMessage
        id="xpack.fleet.agentList.versionView.upgradeGroup"
        defaultMessage="Upgrade {count, plural, one {# agent} other {# agents}}"
        values={{ count: group.behindTotal }}
      />
    </EuiButton>
  );
};
