/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPortal,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';

import type { AgentPolicy } from '../../../../../types';
import { useAuthz } from '../../../../../hooks';
import { AgentUpgradeAgentModal } from '../../../components';
import { useAgentVersionSummary } from '../../hooks/use_agent_version_summary';
import { useTrackedUpgrades } from '../../hooks/use_tracked_upgrades';
import { combineKuery, countAgentsBehind } from '../../utils/group_agent_versions';

import { MinorVersionSection } from './minor_version_section';
import type { GroupUpgradeRequest } from './upgrade_group_button';
import { UpgradeProgressBadge } from './upgrade_progress_badge';
import { minorUpgradeKey, patchUpgradeKey, type UpgradeTracking } from './upgrade_tracking';

/** Minor groups rendered before "Show more". Only reached in the rare case of very many versions. */
const INITIAL_VISIBLE_GROUPS = 100;
/** Patch tables kept open at once: each one polls the agents of its version. */
export const MAX_OPEN_PATCH_TABLES = 5;

export const AgentVersionGroupedView: React.FC<{
  kuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  showUpgradeable: boolean;
  agentPoliciesIndexedById: Record<string, AgentPolicy>;
  /** Called with a KQL clause to add to the search, to list the agents of one version group. */
  onShowInList: (versionKuery: string) => void;
  /** Opens the agent activity, where the details of an upgrade are listed. */
  onViewAgentActivity?: () => void;
  /** Only list the versions that are behind the latest one. */
  behindLatestOnly?: boolean;
  onBehindLatestOnlyChange?: (behindLatestOnly: boolean) => void;
}> = ({
  kuery,
  showInactive,
  showAgentless,
  showUpgradeable,
  agentPoliciesIndexedById,
  onShowInList,
  onViewAgentActivity,
  behindLatestOnly = false,
  onBehindLatestOnlyChange,
}) => {
  const { groups, latestVersion, totalAgents, otherAgents, isLoading, isError, refetch } =
    useAgentVersionSummary({ kuery, showInactive, showAgentless });
  const canUpgradeAgents = useAuthz().fleet.allAgents;

  // The group being upgraded: its agents are the ones of the group within the current filters.
  const [groupToUpgrade, setGroupToUpgrade] = useState<
    { kuery: string; agentCount: number; groupKey: string; label: string } | undefined
  >();
  const onUpgrade = useCallback(
    ({ versionKuery, agentCount, groupKey, label }: GroupUpgradeRequest) =>
      setGroupToUpgrade({
        kuery: combineKuery(kuery, versionKuery),
        agentCount,
        groupKey,
        label,
      }),
    [kuery]
  );

  const { upgrades: trackedUpgrades, track, dismiss } = useTrackedUpgrades();
  const upgradeTracking: UpgradeTracking = useMemo(
    () => ({
      byKey: Object.fromEntries(trackedUpgrades.map((state) => [state.groupKey, state])),
      onDismiss: dismiss,
      onViewActivity: onViewAgentActivity,
    }),
    [trackedUpgrades, dismiss, onViewAgentActivity]
  );

  const [openMinorKeys, setOpenMinorKeys] = useState<string[]>([]);
  const [openPatchKeys, setOpenPatchKeys] = useState<string[]>([]);
  const [visibleGroups, setVisibleGroups] = useState(INITIAL_VISIBLE_GROUPS);

  // Without the latest version there is nothing to be behind of: every version is listed
  const isBehindLatestOnly = behindLatestOnly && Boolean(latestVersion);
  const listedGroups = useMemo(
    () => (isBehindLatestOnly ? groups.filter((group) => group.behindTotal > 0) : groups),
    [groups, isBehindLatestOnly]
  );
  const shownGroups = useMemo(
    () => listedGroups.slice(0, visibleGroups),
    [listedGroups, visibleGroups]
  );
  // An upgrade whose group is gone, because all its agents were upgraded, keeps its progress here
  const detachedUpgrades = useMemo(() => {
    const shownKeys = new Set(
      shownGroups.flatMap((group) => [
        minorUpgradeKey(group.key),
        // A group with a single patch version has no row for it, so that upgrade has no place there
        ...(group.patches.length > 1
          ? group.patches.map((patch) => patchUpgradeKey(group.key, patch.key))
          : []),
      ])
    );
    return trackedUpgrades.filter((state) => !shownKeys.has(state.groupKey));
  }, [shownGroups, trackedUpgrades]);
  const detachedUpgradeBadges = detachedUpgrades.length > 0 && (
    <>
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        {detachedUpgrades.map((state) => (
          <EuiFlexItem grow={false} key={state.groupKey}>
            <UpgradeProgressBadge
              showLabel
              state={state}
              onDismiss={() => dismiss(state.groupKey)}
              onViewActivity={onViewAgentActivity}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
    </>
  );
  const listedAgents = useMemo(() => groups.reduce((sum, group) => sum + group.total, 0), [groups]);
  const agentsBehind = useMemo(() => countAgentsBehind(listedGroups), [listedGroups]);

  const onToggleMinor = useCallback((key: string, isOpen: boolean) => {
    setOpenMinorKeys((keys) =>
      isOpen ? [...keys.filter((k) => k !== key), key] : keys.filter((k) => k !== key)
    );
  }, []);

  const onTogglePatch = useCallback((key: string, isOpen: boolean) => {
    setOpenPatchKeys((keys) => {
      const without = keys.filter((k) => k !== key);
      // Opening one more than the maximum closes the one opened first.
      return isOpen ? [...without, key].slice(-MAX_OPEN_PATCH_TABLES) : without;
    });
  }, []);

  // "Expand all" opens the groups that list their versions. A group that lists agents right away
  // (a single patch version, or no version) is left alone: opening them all would send a request
  // for a table of agents each.
  const expandAll = useCallback(
    () =>
      setOpenMinorKeys(
        shownGroups
          .filter((group) => !group.isUnknown && group.patches.length > 1)
          .map((group) => group.key)
      ),
    [shownGroups]
  );
  const collapseAll = useCallback(() => {
    setOpenMinorKeys([]);
    setOpenPatchKeys([]);
  }, []);

  if (isLoading) {
    return (
      <EuiFlexGroup justifyContent="center" data-test-subj="agentVersionViewLoading">
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  if (isError) {
    return (
      <KbnDangerCallout
        announceOnMount
        data-test-subj="agentVersionViewError"
        title={i18n.translate('xpack.fleet.agentList.versionView.errorTitle', {
          defaultMessage: 'Unable to load the agent versions',
        })}
        text={
          <p>
            <FormattedMessage
              id="xpack.fleet.agentList.versionView.errorText"
              defaultMessage="Check your search and filters, then try again."
            />
          </p>
        }
      />
    );
  }

  if (groups.length === 0) {
    return (
      <>
        {detachedUpgradeBadges}
        <EuiEmptyPrompt
          data-test-subj="agentVersionViewEmpty"
          iconType="magnify"
          title={
            <h3>
              {i18n.translate('xpack.fleet.agentList.versionView.emptyTitle', {
                defaultMessage: 'No agents match the search and filters',
              })}
            </h3>
          }
        />
      </>
    );
  }

  return (
    <>
      {groupToUpgrade && (
        <EuiPortal>
          <AgentUpgradeAgentModal
            agents={groupToUpgrade.kuery}
            agentCount={groupToUpgrade.agentCount}
            onActionCreated={({ actionId, version, agentCount }) =>
              track(groupToUpgrade.groupKey, {
                actionId,
                targetVersion: version,
                label: groupToUpgrade.label,
                agentCount,
                startedAt: new Date().toISOString(),
              })
            }
            onClose={() => {
              setGroupToUpgrade(undefined);
              refetch();
            }}
          />
        </EuiPortal>
      )}
      {detachedUpgradeBadges}
      {showUpgradeable && (
        <>
          <KbnInfoCallout
            data-test-subj="agentVersionViewUpgradeableNote"
            title={i18n.translate('xpack.fleet.agentList.versionView.upgradeableNoteTitle', {
              defaultMessage: 'The "Upgrade available" filter does not apply to this view',
            })}
            text={
              <p>
                <FormattedMessage
                  id="xpack.fleet.agentList.versionView.upgradeableNoteText"
                  defaultMessage="Every version is listed, and versions behind the latest one are marked."
                />
              </p>
            }
          />
          <EuiSpacer size="m" />
        </>
      )}
      {otherAgents > 0 && (
        <>
          <KbnWarningCallout
            announceOnMount
            data-test-subj="agentVersionViewOtherAgentsCallout"
            title={i18n.translate('xpack.fleet.agentList.versionView.otherAgentsTitle', {
              defaultMessage: "Some versions aren't shown",
            })}
            text={
              <p>
                <FormattedMessage
                  id="xpack.fleet.agentList.versionView.otherAgentsText"
                  defaultMessage="This view lists up to 1,000 versions. {count, plural, one {# agent runs} other {# agents run}} other versions and {count, plural, one {isn't} other {aren't}} included in the groups below. Use the search or filters to narrow the list."
                  values={{ count: otherAgents }}
                />
              </p>
            }
          />
          <EuiSpacer size="m" />
        </>
      )}
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="subdued" data-test-subj="agentVersionViewSummary">
            <FormattedMessage
              id="xpack.fleet.agentList.versionView.summary"
              defaultMessage="Showing {agents} across {versions}.{latest}"
              values={{
                agents: (
                  <strong>
                    {isBehindLatestOnly
                      ? i18n.translate('xpack.fleet.agentList.versionView.summaryBehindAgents', {
                          defaultMessage:
                            '{count, plural, one {# agent behind the latest version} other {# agents behind the latest version}}',
                          values: { count: agentsBehind },
                        })
                      : otherAgents > 0
                        ? i18n.translate('xpack.fleet.agentList.versionView.summaryPartialAgents', {
                            defaultMessage: '{listed} of {total} agents',
                            values: {
                              listed: listedAgents.toLocaleString(),
                              total: (listedAgents + otherAgents).toLocaleString(),
                            },
                          })
                        : i18n.translate('xpack.fleet.agentList.versionView.summaryAgents', {
                            defaultMessage: '{count, plural, one {# agent} other {# agents}}',
                            values: { count: totalAgents },
                          })}
                  </strong>
                ),
                versions: (
                  <strong>
                    {i18n.translate('xpack.fleet.agentList.versionView.summaryVersions', {
                      defaultMessage: '{count, plural, one {# version} other {# versions}}',
                      values: { count: listedGroups.length },
                    })}
                  </strong>
                ),
                latest: latestVersion ? (
                  <>
                    {' '}
                    <FormattedMessage
                      id="xpack.fleet.agentList.versionView.summaryLatest"
                      defaultMessage="Latest available version: {version}"
                      values={{ version: <strong>{latestVersion}</strong> }}
                    />
                  </>
                ) : (
                  ''
                ),
              }}
            />
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            {latestVersion && onBehindLatestOnlyChange && (
              <EuiFlexItem grow={false}>
                <EuiSwitch
                  compressed
                  data-test-subj="agentVersionViewBehindOnly"
                  label={i18n.translate('xpack.fleet.agentList.versionView.behindOnly', {
                    defaultMessage: 'Behind latest only',
                  })}
                  checked={isBehindLatestOnly}
                  onChange={(event) => onBehindLatestOnlyChange(event.target.checked)}
                />
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                data-test-subj="agentVersionViewExpandAll"
                onClick={expandAll}
              >
                {i18n.translate('xpack.fleet.agentList.versionView.expandAll', {
                  defaultMessage: 'Expand all',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                data-test-subj="agentVersionViewCollapseAll"
                onClick={collapseAll}
              >
                {i18n.translate('xpack.fleet.agentList.versionView.collapseAll', {
                  defaultMessage: 'Collapse all',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {isBehindLatestOnly && listedGroups.length === 0 && (
        <EuiEmptyPrompt
          data-test-subj="agentVersionViewNoneBehind"
          iconType="checkCircle"
          title={
            <h3>
              {i18n.translate('xpack.fleet.agentList.versionView.noneBehindTitle', {
                defaultMessage: 'No agent is behind the latest version',
              })}
            </h3>
          }
          actions={
            <EuiButtonEmpty onClick={() => onBehindLatestOnlyChange?.(false)}>
              {i18n.translate('xpack.fleet.agentList.versionView.showAllVersions', {
                defaultMessage: 'Show all versions',
              })}
            </EuiButtonEmpty>
          }
        />
      )}
      {shownGroups.map((group) => (
        <React.Fragment key={group.key}>
          <MinorVersionSection
            group={group}
            baseKuery={kuery}
            isOpen={openMinorKeys.includes(group.key)}
            onToggle={(isOpen) => onToggleMinor(group.key, isOpen)}
            openPatchKeys={openPatchKeys}
            onTogglePatch={onTogglePatch}
            onShowInList={onShowInList}
            onUpgrade={canUpgradeAgents ? onUpgrade : undefined}
            upgrades={upgradeTracking}
            showInactive={showInactive}
            showAgentless={showAgentless}
            agentPoliciesIndexedById={agentPoliciesIndexedById}
          />
          <EuiSpacer size="s" />
        </React.Fragment>
      ))}
      {listedGroups.length > shownGroups.length && (
        <EuiButtonEmpty
          size="s"
          data-test-subj="agentVersionViewShowMoreGroups"
          onClick={() => setVisibleGroups((count) => count + INITIAL_VISIBLE_GROUPS)}
        >
          {i18n.translate('xpack.fleet.agentList.versionView.showMoreGroups', {
            defaultMessage: 'Show {count} more versions',
            values: { count: listedGroups.length - shownGroups.length },
          })}
        </EuiButtonEmpty>
      )}
    </>
  );
};
