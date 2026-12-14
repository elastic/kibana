/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiAccordion, EuiButtonEmpty, EuiHorizontalRule, EuiPanel, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { AgentPolicy } from '../../../../../types';
import {
  buildGroupKuery,
  combineKuery,
  type MinorVersionGroup,
} from '../../utils/group_agent_versions';

import { PatchAgentsTable } from './patch_agents_table';
import { PatchVersionSection } from './patch_version_section';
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
  showInactive,
  showAgentless,
  agentPoliciesIndexedById,
}) => {
  const [visiblePatches, setVisiblePatches] = useState(INITIAL_VISIBLE_PATCHES);
  const versionKuery = buildGroupKuery(group);
  const hiddenPatches = group.patches.length - visiblePatches;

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
          />
        }
        extraAction={
          <EuiButtonEmpty
            size="s"
            data-test-subj={`agentVersionShowInList-${group.key}`}
            onClick={() => onShowInList(versionKuery)}
          >
            {i18n.translate('xpack.fleet.agentList.versionView.showInList', {
              defaultMessage: 'Show in list',
            })}
          </EuiButtonEmpty>
        }
      >
        <EuiHorizontalRule margin="m" />
        {group.isUnknown ? (
          <PatchAgentsTable
            kuery={combineKuery(baseKuery, versionKuery)}
            isOpen={isOpen}
            showInactive={showInactive}
            showAgentless={showAgentless}
            agentPoliciesIndexedById={agentPoliciesIndexedById}
          />
        ) : (
          <>
            {group.patches.slice(0, visiblePatches).map((patch) => (
              <React.Fragment key={patch.key}>
                <PatchVersionSection
                  minorKey={group.key}
                  group={patch}
                  baseKuery={baseKuery}
                  isOpen={openPatchKeys.includes(`${group.key}/${patch.key}`)}
                  onToggle={(open) => onTogglePatch(`${group.key}/${patch.key}`, open)}
                  onShowInList={onShowInList}
                  showInactive={showInactive}
                  showAgentless={showAgentless}
                  agentPoliciesIndexedById={agentPoliciesIndexedById}
                />
                <EuiSpacer size="s" />
              </React.Fragment>
            ))}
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
