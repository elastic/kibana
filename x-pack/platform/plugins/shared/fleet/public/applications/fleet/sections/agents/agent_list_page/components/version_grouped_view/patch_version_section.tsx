/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiAccordion, EuiButtonEmpty, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { AgentPolicy } from '../../../../../types';
import {
  buildGroupKuery,
  combineKuery,
  type PatchVersionGroup,
} from '../../utils/group_agent_versions';

import { PatchAgentsTable } from './patch_agents_table';
import type { GroupUpgradeRequest } from './upgrade_group_button';
import { UpgradeGroupButton } from './upgrade_group_button';
import { UpgradeProgressBadge } from './upgrade_progress_badge';
import {
  isUpgradeActive,
  minorUpgradeKey,
  patchUpgradeKey,
  type UpgradeTracking,
} from './upgrade_tracking';
import { VersionSectionHeader } from './version_section_header';

export const PatchVersionSection: React.FC<{
  minorKey: string;
  group: PatchVersionGroup;
  baseKuery?: string;
  isOpen: boolean;
  onToggle: (isOpen: boolean) => void;
  onShowInList: (versionKuery: string) => void;
  /** Undefined when the user cannot upgrade agents: the upgrade button is then not shown. */
  onUpgrade?: (request: GroupUpgradeRequest) => void;
  upgrades: UpgradeTracking;
  showInactive: boolean;
  showAgentless: boolean;
  agentPoliciesIndexedById: Record<string, AgentPolicy>;
}> = ({
  minorKey,
  group,
  baseKuery,
  isOpen,
  onToggle,
  onShowInList,
  onUpgrade,
  upgrades,
  showInactive,
  showAgentless,
  agentPoliciesIndexedById,
}) => {
  const versionKuery = buildGroupKuery(group);
  const groupKey = patchUpgradeKey(minorKey, group.key);
  const upgrade = upgrades.byKey[groupKey];
  // The agents of this version are also upgraded by an upgrade of their whole minor group
  const isUpgradeDisabled =
    isUpgradeActive(upgrades, groupKey) || isUpgradeActive(upgrades, minorUpgradeKey(minorKey));

  return (
    <>
      <EuiAccordion
        id={`agent-version-patch-${minorKey}-${group.key}`}
        data-test-subj={`agentVersionPatch-${group.key}`}
        arrowDisplay="left"
        paddingSize="s"
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={onToggle}
        buttonContent={
          <VersionSectionHeader
            level="patch"
            label={group.label}
            total={group.total}
            statusSummary={group.statusSummary}
            isBehind={group.isBehind}
            isLatest={group.isLatest}
          />
        }
        extraAction={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            {upgrade && (
              <EuiFlexItem grow={false}>
                <UpgradeProgressBadge
                  state={upgrade}
                  onDismiss={() => upgrades.onDismiss(groupKey)}
                  onViewActivity={upgrades.onViewActivity}
                />
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                data-test-subj={`agentVersionShowInList-${group.key}`}
                onClick={() => onShowInList(versionKuery)}
              >
                {i18n.translate('xpack.fleet.agentList.versionView.showInList', {
                  defaultMessage: 'Show in list',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <UpgradeGroupButton
                group={group}
                groupKey={groupKey}
                size="xs"
                isDisabled={isUpgradeDisabled}
                onUpgrade={onUpgrade}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      >
        <PatchAgentsTable
          kuery={combineKuery(baseKuery, versionKuery)}
          isOpen={isOpen}
          showInactive={showInactive}
          showAgentless={showAgentless}
          agentPoliciesIndexedById={agentPoliciesIndexedById}
        />
      </EuiAccordion>
    </>
  );
};
