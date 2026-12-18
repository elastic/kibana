/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiSpacer,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { AgentPolicy } from '../../../../../types';
import {
  buildGroupKuery,
  combineKuery,
  type MinorVersionGroup,
} from '../../utils/group_agent_versions';

import { PatchAgentsTable } from './patch_agents_table';
import { PatchVersionSection } from './patch_version_section';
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

/** Patch versions shown in a minor group before "Show more". */
export const INITIAL_VISIBLE_PATCHES = 10;

export const MinorVersionSection: React.FC<{
  group: MinorVersionGroup;
  baseKuery?: string;
  isOpen: boolean;
  onToggle: (isOpen: boolean) => void;
  openPatchKeys: string[];
  onTogglePatch: (patchKey: string, isOpen: boolean) => void;
  onShowInList: (versionKuery: string) => void;
  /** Undefined when the user cannot upgrade agents: the upgrade buttons are then not shown. */
  onUpgrade?: (request: GroupUpgradeRequest) => void;
  upgrades: UpgradeTracking;
  showInactive: boolean;
  showAgentless: boolean;
  agentPoliciesIndexedById: Record<string, AgentPolicy>;
}> = ({
  group,
  baseKuery,
  isOpen,
  onToggle,
  openPatchKeys,
  onTogglePatch,
  onShowInList,
  onUpgrade,
  upgrades,
  showInactive,
  showAgentless,
  agentPoliciesIndexedById,
}) => {
  const [visiblePatches, setVisiblePatches] = useState(INITIAL_VISIBLE_PATCHES);
  const versionKuery = buildGroupKuery(group);
  const groupKey = minorUpgradeKey(group.key);
  const upgrade = upgrades.byKey[groupKey];
  // An upgrade of one of the patch versions is going on in the agents of this group too
  const isUpgradeDisabled =
    isUpgradeActive(upgrades, groupKey) ||
    group.patches.some((patch) => isUpgradeActive(upgrades, patchUpgradeKey(group.key, patch.key)));
  // A version with an upgrade to follow is always shown, even beyond the first ones
  const shownPatches = group.patches.filter(
    (patch, index) =>
      index < visiblePatches || Boolean(upgrades.byKey[patchUpgradeKey(group.key, patch.key)])
  );
  const hiddenPatches = group.patches.length - shownPatches.length;
  // With a single patch version, a row for it would repeat the header of the group: the agents are
  // listed right under the group, as for the agents without a version
  const listsAgentsDirectly = group.isUnknown || group.patches.length === 1;

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={`agentVersionGroup-${group.key}`}>
      <EuiAccordion
        id={`agent-version-minor-${group.key}`}
        arrowDisplay="left"
        paddingSize="none"
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={onToggle}
        buttonContent={
          <VersionSectionHeader
            level="minor"
            label={group.label}
            total={group.total}
            statusSummary={group.statusSummary}
            isBehind={group.isBehind}
            isLatest={group.isLatest}
            patchCount={group.isUnknown ? undefined : group.patches.length}
            singlePatchVersion={group.patches.length === 1 ? group.patches[0].label : undefined}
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
                size="s"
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
                size="s"
                isDisabled={isUpgradeDisabled}
                onUpgrade={onUpgrade}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      >
        {/* No margin on the rule: its top margin collapses out of the accordion content, which is then
            measured too short and clips the last row */}
        <EuiSpacer size="s" />
        <EuiHorizontalRule margin="none" />
        <EuiSpacer size="m" />
        {listsAgentsDirectly ? (
          <PatchAgentsTable
            kuery={combineKuery(baseKuery, versionKuery)}
            isOpen={isOpen}
            showInactive={showInactive}
            showAgentless={showAgentless}
            agentPoliciesIndexedById={agentPoliciesIndexedById}
          />
        ) : (
          <>
            {shownPatches.map((patch, index) => (
              <React.Fragment key={patch.key}>
                {/* A divider between the patch versions, so that their rows do not run into each other.
                    Spacers on both sides, not margins: see the note on the rule above. */}
                {index > 0 && (
                  <>
                    <EuiSpacer size="m" />
                    <EuiHorizontalRule margin="none" />
                    <EuiSpacer size="m" />
                  </>
                )}
                <PatchVersionSection
                  minorKey={group.key}
                  group={patch}
                  baseKuery={baseKuery}
                  isOpen={openPatchKeys.includes(`${group.key}/${patch.key}`)}
                  onToggle={(open) => onTogglePatch(`${group.key}/${patch.key}`, open)}
                  onShowInList={onShowInList}
                  onUpgrade={onUpgrade}
                  upgrades={upgrades}
                  showInactive={showInactive}
                  showAgentless={showAgentless}
                  agentPoliciesIndexedById={agentPoliciesIndexedById}
                />
              </React.Fragment>
            ))}
            <EuiSpacer size="s" />
            {hiddenPatches > 0 && (
              <EuiButtonEmpty
                size="s"
                data-test-subj={`agentVersionShowMorePatches-${group.key}`}
                onClick={() => setVisiblePatches((count) => count + INITIAL_VISIBLE_PATCHES)}
              >
                {i18n.translate('xpack.fleet.agentList.versionView.showMorePatches', {
                  defaultMessage: 'Show {count} more versions',
                  values: { count: hiddenPatches },
                })}
              </EuiButtonEmpty>
            )}
          </>
        )}
      </EuiAccordion>
    </EuiPanel>
  );
};
