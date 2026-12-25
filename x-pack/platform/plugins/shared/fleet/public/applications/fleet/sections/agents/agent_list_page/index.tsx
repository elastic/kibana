/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useState, useMemo, useCallback, useRef } from 'react';
import { differenceBy, isEqual } from 'lodash';
import { EuiSpacer, EuiPortal, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';

import { isStuckInUpdating } from '../../../../../../common/services/agent_status';
import { FLEET_SERVER_PACKAGE } from '../../../../../../common';
import { AGENT_TYPE_OPAMP, AGENTS_PREFIX } from '../../../../../../common/constants';
import {
  isAgentMigrationSupported,
  isAgentPrivilegeLevelChangeSupported,
  isRootPrivilegeRequired,
} from '../../../../../../common/services';
import { removeVersionSuffixFromPolicyId } from '../../../../../../common/services/version_specific_policies_utils';
import type { Agent } from '../../../types';

import {
  useBreadcrumbs,
  useStartServices,
  useFlyoutContext,
  useFleetServerStandalone,
  useAgentListOverview,
} from '../../../hooks';
import { AgentEnrollmentFlyout, UninstallCommandFlyout } from '../../../components';
import { policyHasFleetServer } from '../../../services';
import { SO_SEARCH_LIMIT } from '../../../constants';
import {
  AgentReassignAgentPolicyModal,
  AgentForceUnenrollModal,
  AgentUnenrollAgentModal,
  AgentRemoveCollectorModal,
  AgentUpgradeAgentModal,
  FleetServerCloudUnhealthyCallout,
  FleetServerMissingEncryptionKeyCallout,
  FleetServerOnPremUnhealthyCallout,
} from '../components';
import { useFleetServerUnhealthy } from '../hooks/use_fleet_server_unhealthy';
import { isAgentSelectable as isAgentSelectableService } from '../services/is_agent_selectable';

import { AgentRequestDiagnosticsModal } from '../components/agent_request_diagnostics_modal';
import { ManageAutoUpgradeAgentsModal } from '../components/manage_auto_upgrade_agents_modal';
import { AgentDetailsJsonFlyout } from '../agent_details_page/components/agent_details_json_flyout';
import { AgentRollbackModal } from '../components/agent_rollback_modal';
import { AgentRestartModal } from '../components/agent_restart_modal';
import { AgentPolicyYamlFlyout } from '../../../components';

import type { SelectionMode } from './components/types';

import {
  AgentListTable,
  AgentListViewToggle,
  AgentVersionGroupedView,
  FleetInsightsPanel,
  AgentSoftLimitCallout,
  AgentTableHeader,
  SearchAndFilterBar,
  TableRowActions,
  TagsAddRemove,
  AgentActivityFlyout,
  AgentMigrateFlyout,
  ChangeAgentPrivilegeLevelFlyout,
} from './components';
import { AddCollectorFlyout } from './components/add_collector_flyout';
import { useAgentSoftLimit, useMissingEncryptionKeyCallout, useFetchAgentsData } from './hooks';
import { combineKuery } from './utils/group_agent_versions';
import type { InsightAction, InsightTileId } from './utils/insight_signals';
import type { InsightListState } from './utils/insight_selection';
import { isInsightApplied, resolveInsightClick } from './utils/insight_selection';

export const AgentListPage: React.FunctionComponent<{}> = () => {
  const { cloud } = useStartServices();
  const { isAgentListOverviewEnabled } = useAgentListOverview();
  useBreadcrumbs('agent_list');

  // Table and search states
  const [selectedAgents, setSelectedAgents] = useState<Agent[]>([]);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('manual');

  // Agent enrollment flyout state
  const [enrollmentFlyout, setEnrollmentFlyoutState] = useState<{
    isOpen: boolean;
    selectedPolicyId?: string;
  }>({
    isOpen: false,
  });
  const [isAgentActivityFlyoutOpen, setAgentActivityFlyoutOpen] = useState(false);
  const [isManageAutoUpgradeModalOpen, setManageAutoUpgradeModalOpen] = useState(false);

  const [selectedPolicyId, setSelectedPolicyId] = useState<string | undefined>();
  const flyoutContext = useFlyoutContext();

  // Agent actions states
  const [agentToReassign, setAgentToReassign] = useState<Agent | undefined>(undefined);
  const [agentToUnenroll, setAgentToUnenroll] = useState<Agent | undefined>(undefined);
  const [agentToForceUnenroll, setAgentToForceUnenroll] = useState<Agent | undefined>(undefined);
  const [agentToGetUninstallCommand, setAgentToGetUninstallCommand] = useState<Agent | undefined>(
    undefined
  );
  const [agentToUpgrade, setAgentToUpgrade] = useState<Agent | undefined>(undefined);
  const [agentToAddRemoveTags, setAgentToAddRemoveTags] = useState<Agent | undefined>(undefined);
  const [tagsPopoverButton, setTagsPopoverButton] = useState<HTMLElement>();
  const [showTagsAddRemove, setShowTagsAddRemove] = useState(false);
  const closeTagsActionsMenuRef = useRef<() => void>();
  const [agentToRequestDiagnostics, setAgentToRequestDiagnostics] = useState<Agent | undefined>(
    undefined
  );
  const [agentToMigrate, setAgentToMigrate] = useState<Agent | undefined>(undefined);
  const [agentToChangePrivilege, setAgentToChangePrivilege] = useState<Agent | undefined>(
    undefined
  );
  const [agentToViewJson, setAgentToViewJson] = useState<Agent | undefined>(undefined);
  const [agentToViewPolicy, setAgentToViewPolicy] = useState<Agent | undefined>(undefined);
  const [agentToRollback, setAgentToRollback] = useState<Agent | undefined>(undefined);
  const [agentToRestart, setAgentToRestart] = useState<Agent | undefined>(undefined);
  const [agentToRemoveCollector, setAgentToRemoveCollector] = useState<Agent | undefined>(
    undefined
  );

  const [isAddCollectorFlyoutOpen, setAddCollectorFlyoutOpen] = useState(false);

  const [showAgentActivityTour, setShowAgentActivityTour] = useState(false);

  const {
    allTags,
    agentsOnCurrentPage,
    agentsStatus,
    isLoading,
    nAgentsInTable,
    totalInactiveAgents,
    totalManagedAgentIds,
    managedAgentsOnCurrentPage,
    showUpgradeable,
    setShowUpgradeable,
    viewMode,
    setViewMode,
    showAgentsInList,
    insightsCollapsed,
    setInsightsCollapsed,
    behindLatestOnly,
    selectedInsight,
    setBehindLatestOnly,
    showByVersion,
    showInactive,
    showAgentless,
    search,
    setSearch,
    selectedAgentPolicies,
    setSelectedAgentPolicies,
    sort,
    selectedStatus,
    setSelectedStatus,
    selectedTags,
    setSelectedTags,
    allAgentPolicies,
    agentPoliciesRequest,
    agentPoliciesIndexedById,
    page,
    pageSizeOptions,
    kuery,
    kueryWithoutStatus,
    draftKuery,
    setDraftKuery,
    fetchData,
    queryHasChanged,
    latestAgentActionErrors,
    setLatestAgentActionErrors,
    scheduledActionsCount,
    scheduledActionsCapped,
    isUsingFilter,
    onTableChange,
    clearFilters: clearFiltersFromSession,
  } = useFetchAgentsData();

  const onSubmitSearch = useCallback(
    (newKuery: string) => {
      setSearch(newKuery);
      onTableChange({
        page: { index: 0, size: page.size },
      });
    },
    [setSearch, onTableChange, page.size]
  );

  const clearFilters = useCallback(() => {
    setDraftKuery('');
    clearFiltersFromSession();
  }, [setDraftKuery, clearFiltersFromSession]);

  // The "By version" view loads no page of agents with the list request, so it takes the policy
  // names from the list of all policies.
  const allAgentPoliciesIndexedById = useMemo(
    () => Object.fromEntries(allAgentPolicies.map((policy) => [policy.id, policy])),
    [allAgentPolicies]
  );

  const onShowVersionInList = useCallback(
    (versionKuery: string) => showAgentsInList({ search: combineKuery(search, versionKuery) }),
    [showAgentsInList, search]
  );

  // The tile whose action is applied: one at a time, clicking another one replaces it
  const insightListState: InsightListState = useMemo(
    () => ({ viewMode, behindLatestOnly, search, selectedStatus }),
    [viewMode, behindLatestOnly, search, selectedStatus]
  );
  const activeInsightId = isInsightApplied(selectedInsight, insightListState)
    ? selectedInsight?.id
    : undefined;

  const onInsightAction = useCallback(
    (action: InsightAction, tileId: InsightTileId) => {
      const result = resolveInsightClick({ id: tileId, action }, selectedInsight, insightListState);
      const filters = {
        search: result.search,
        selectedStatus: result.selectedStatus,
        selectedInsight: result.selected,
      };
      if (result.view === 'byVersion') {
        showByVersion(result.behindLatestOnly ?? true, filters);
      } else {
        showAgentsInList(filters);
      }
    },
    [showByVersion, showAgentsInList, selectedInsight, insightListState]
  );

  // `agentPoliciesIndexedById` is keyed by base policy id; resolve with suffix stripped so that
  // agents on a version-specific variant (`my-policy#9.2`) look up correctly.
  const getAgentPolicy = useCallback(
    (agent?: Agent | null) =>
      agent?.policy_id
        ? agentPoliciesIndexedById[removeVersionSuffixFromPolicyId(agent.policy_id)]
        : undefined,
    [agentPoliciesIndexedById]
  );

  const unsupportedMigrateAgents = useMemo(() => {
    const protectedAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) => getAgentPolicy(agent)?.is_protected)
      : [];
    const fleetAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) =>
          getAgentPolicy(agent)?.package_policies?.some(
            (p) => p.package?.name === FLEET_SERVER_PACKAGE
          )
        )
      : [];
    const unsupportedVersionAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) => !isAgentMigrationSupported(agent))
      : [];
    return [...protectedAgents, ...fleetAgents, ...unsupportedVersionAgents];
  }, [selectedAgents, getAgentPolicy]);

  const unsupportedPrivilegeLevelChangeAgents = useMemo(() => {
    const alreadyUnprivilegedAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter(
          (agent) => agent.local_metadata?.elastic?.agent?.unprivileged === true
        )
      : [];
    const rootAccessNeededAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) =>
          isRootPrivilegeRequired(getAgentPolicy(agent)?.package_policies || [])
        )
      : [];
    const fleetServerAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) =>
          getAgentPolicy(agent)?.package_policies?.some(
            (p) => p.package?.name === FLEET_SERVER_PACKAGE
          )
        )
      : [];
    const unsupportedVersionAgents = Array.isArray(selectedAgents)
      ? selectedAgents.filter((agent) => !isAgentPrivilegeLevelChangeSupported(agent))
      : [];
    return [
      ...alreadyUnprivilegedAgents,
      ...rootAccessNeededAgents,
      ...fleetServerAgents,
      ...unsupportedVersionAgents,
    ];
  }, [selectedAgents, getAgentPolicy]);

  // Uses the full policies of the listed agents: the bulk menu only receives policy summaries,
  // which lack the package policies needed to detect Fleet Server. A query selection has no agents
  // to inspect.
  const selectionHasFleetServer = useMemo(
    () =>
      selectionMode === 'manual' &&
      selectedAgents.some((agent) => {
        const agentPolicy = getAgentPolicy(agent);
        return agentPolicy ? policyHasFleetServer(agentPolicy) : false;
      }),
    [selectionMode, selectedAgents, getAgentPolicy]
  );

  const renderActions = (agent: Agent) => {
    const agentPolicy = getAgentPolicy(agent);

    // refreshing agent tags passed to TagsAddRemove component
    if (agentToAddRemoveTags?.id === agent.id && !isEqual(agent.tags, agentToAddRemoveTags.tags)) {
      setAgentToAddRemoveTags(agent);
    }
    return (
      <TableRowActions
        agent={agent}
        agentPolicy={agentPolicy}
        onReassignClick={() => setAgentToReassign(agent)}
        onUnenrollClick={() => setAgentToUnenroll(agent)}
        onForceUnenrollClick={() => setAgentToForceUnenroll(agent)}
        onUpgradeClick={() => setAgentToUpgrade(agent)}
        onAddRemoveTagsClick={(button, closeMenu) => {
          setTagsPopoverButton(button);
          setAgentToAddRemoveTags(agent);
          setShowTagsAddRemove(!showTagsAddRemove);
          closeTagsActionsMenuRef.current = closeMenu;
        }}
        onGetUninstallCommandClick={() => setAgentToGetUninstallCommand(agent)}
        onRequestDiagnosticsClick={() => setAgentToRequestDiagnostics(agent)}
        onMigrateAgentClick={() => setAgentToMigrate(agent)}
        onChangeAgentPrivilegeLevelClick={() => setAgentToChangePrivilege(agent)}
        onViewAgentJsonClick={() => setAgentToViewJson(agent)}
        onViewAgentPolicyClick={() => setAgentToViewPolicy(agent)}
        onRollbackClick={() => setAgentToRollback(agent)}
        onRestartClick={() => setAgentToRestart(agent)}
        onRemoveCollectorClick={() => setAgentToRemoveCollector(agent)}
      />
    );
  };

  const isAgentSelectable = useCallback(
    (agent: Agent) => isAgentSelectableService(agent, agentPoliciesIndexedById),
    [agentPoliciesIndexedById]
  );

  const onSelectionChange = (newAgents: Agent[]) => {
    if (selectionMode === 'query' && newAgents.length < selectedAgents.length) {
      // differentiating between selection changed by agents dropping from current page or user action
      const areSelectedAgentsStillVisible =
        selectedAgents.length > 0 &&
        differenceBy(selectedAgents, agentsOnCurrentPage, 'id').length === 0;
      if (!areSelectedAgentsStillVisible) {
        // force selecting all agents on current page if staying in query mode
        return setSelectedAgents(agentsOnCurrentPage.filter((agent) => isAgentSelectable(agent)));
      } else {
        setSelectionMode('manual');
      }
    }
    setSelectedAgents(newAgents);
  };

  const onSelectedStatusChange = (status: string[]) => {
    if (selectionMode === 'query') {
      setSelectionMode('manual');
    }
    setSelectedStatus(status);
  };

  const onSelectedAgentPoliciesChange = (policies: string[]) => {
    if (selectionMode === 'query') {
      setSelectionMode('manual');
    }
    setSelectedAgentPolicies(policies);
  };

  const agentToUnenrollHasFleetServer = useMemo(() => {
    const agentPolicy = getAgentPolicy(agentToUnenroll);
    return agentPolicy ? policyHasFleetServer(agentPolicy) : false;
  }, [agentToUnenroll, getAgentPolicy]);

  const agentToForceUnenrollHasFleetServer = useMemo(() => {
    const agentPolicy = getAgentPolicy(agentToForceUnenroll);
    return agentPolicy ? policyHasFleetServer(agentPolicy) : false;
  }, [agentToForceUnenroll, getAgentPolicy]);

  // Missing Encryption key
  const [canShowMissingEncryptionKeyCallout, dismissEncryptionKeyCallout] =
    useMissingEncryptionKeyCallout();

  // Fleet server unhealthy status
  const { isUnhealthy: isFleetServerUnhealthy } = useFleetServerUnhealthy();
  const { isFleetServerStandalone } = useFleetServerStandalone();
  const showUnhealthyCallout = isFleetServerUnhealthy && !isFleetServerStandalone;

  const { shouldDisplayAgentSoftLimit } = useAgentSoftLimit();

  const onClickAddFleetServer = useCallback(() => {
    flyoutContext.openFleetServerFlyout();
  }, [flyoutContext]);

  const onClickAgentActivity = useCallback(() => {
    setAgentActivityFlyoutOpen(true);
    setLatestAgentActionErrors([]);
  }, [setAgentActivityFlyoutOpen, setLatestAgentActionErrors]);

  const refreshAgents = ({ refreshTags = false }: { refreshTags?: boolean } = {}) => {
    fetchData({ refreshTags });
    setShowAgentActivityTour(true);
  };

  return (
    <>
      {isAddCollectorFlyoutOpen && (
        <EuiPortal>
          <AddCollectorFlyout
            onClose={() => setAddCollectorFlyoutOpen(false)}
            onClickViewAgents={() => {
              setAddCollectorFlyoutOpen(false);
              onSubmitSearch(`${AGENTS_PREFIX}.type:${AGENT_TYPE_OPAMP}`);
            }}
          />
        </EuiPortal>
      )}
      {isAgentActivityFlyoutOpen ? (
        <EuiPortal>
          <AgentActivityFlyout
            onAbortSuccess={fetchData}
            onClose={() => setAgentActivityFlyoutOpen(false)}
            openManageAutoUpgradeModal={(policyId: string) => {
              setSelectedPolicyId(policyId);

              setManageAutoUpgradeModalOpen(true);
            }}
            refreshAgentActivity={isLoading}
            setSearch={setSearch}
            setSelectedStatus={setSelectedStatus}
          />
        </EuiPortal>
      ) : null}
      {isManageAutoUpgradeModalOpen ? (
        <EuiPortal>
          <ManageAutoUpgradeAgentsModal
            key={selectedPolicyId}
            onClose={() => setManageAutoUpgradeModalOpen(false)}
            agentPolicy={allAgentPolicies.find((p) => p.id === selectedPolicyId)!}
          />
        </EuiPortal>
      ) : null}
      {enrollmentFlyout.isOpen ? (
        <EuiPortal>
          <AgentEnrollmentFlyout
            agentPolicy={allAgentPolicies.find((p) => p.id === enrollmentFlyout.selectedPolicyId)}
            onClose={() => {
              setEnrollmentFlyoutState({ isOpen: false });
              fetchData();
              agentPoliciesRequest.resendRequest();
            }}
          />
        </EuiPortal>
      ) : null}
      {agentToReassign && (
        <EuiPortal>
          <AgentReassignAgentPolicyModal
            agents={[agentToReassign]}
            agentCount={1}
            onClose={() => {
              setAgentToReassign(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToUnenroll && (
        <EuiPortal>
          <AgentUnenrollAgentModal
            agents={[agentToUnenroll]}
            agentCount={1}
            onClose={() => {
              setAgentToUnenroll(undefined);
              refreshAgents({ refreshTags: true });
            }}
            hasFleetServer={agentToUnenrollHasFleetServer}
          />
        </EuiPortal>
      )}
      {agentToForceUnenroll && (
        <EuiPortal>
          <AgentForceUnenrollModal
            agents={[agentToForceUnenroll]}
            agentCount={1}
            onClose={() => {
              setAgentToForceUnenroll(undefined);
              refreshAgents({ refreshTags: true });
            }}
            hasFleetServer={agentToForceUnenrollHasFleetServer}
          />
        </EuiPortal>
      )}
      {agentToRemoveCollector && (
        <EuiPortal>
          <AgentRemoveCollectorModal
            agents={[agentToRemoveCollector]}
            agentCount={1}
            onClose={() => {
              setAgentToRemoveCollector(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToGetUninstallCommand?.policy_id && (
        <EuiPortal>
          <UninstallCommandFlyout
            target="agent"
            policyId={removeVersionSuffixFromPolicyId(agentToGetUninstallCommand.policy_id)}
            onClose={() => {
              setAgentToGetUninstallCommand(undefined);
              refreshAgents({ refreshTags: true });
            }}
          />
        </EuiPortal>
      )}
      {agentToUpgrade && (
        <EuiPortal>
          <AgentUpgradeAgentModal
            agents={[agentToUpgrade]}
            agentCount={1}
            onClose={() => {
              setAgentToUpgrade(undefined);
              refreshAgents();
            }}
            isUpdating={isStuckInUpdating(agentToUpgrade)}
          />
        </EuiPortal>
      )}
      {agentToRequestDiagnostics && (
        <EuiPortal>
          <AgentRequestDiagnosticsModal
            agents={[agentToRequestDiagnostics]}
            agentCount={1}
            onClose={() => {
              setAgentToRequestDiagnostics(undefined);
            }}
          />
        </EuiPortal>
      )}
      {showTagsAddRemove && (
        <TagsAddRemove
          agentId={agentToAddRemoveTags?.id!}
          allTags={allTags ?? []}
          selectedTags={agentToAddRemoveTags?.tags ?? []}
          button={tagsPopoverButton!}
          onTagsUpdated={(tagsToAdd: string[]) => {
            refreshAgents({ refreshTags: true });
            // close popover if agent is going to disappear from view to prevent UI error
            if (
              tagsToAdd.length > 0 &&
              (selectedTags[0] === 'No tags' || kuery.includes('not tags:*'))
            ) {
              setShowTagsAddRemove(false);
            }
          }}
          onClosePopover={() => {
            setShowTagsAddRemove(false);
            closeTagsActionsMenuRef.current?.();
            closeTagsActionsMenuRef.current = undefined;
          }}
        />
      )}
      {agentToMigrate && (
        <EuiPortal>
          <AgentMigrateFlyout
            agents={[agentToMigrate]}
            agentCount={1}
            unsupportedMigrateAgents={[]}
            onClose={() => {
              setAgentToMigrate(undefined);
            }}
            onSave={() => {
              setAgentToMigrate(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToChangePrivilege && (
        <EuiPortal>
          <ChangeAgentPrivilegeLevelFlyout
            agents={[agentToChangePrivilege]}
            agentCount={1}
            unsupportedAgents={[]}
            onClose={() => {
              setAgentToChangePrivilege(undefined);
            }}
            onSave={() => {
              setAgentToChangePrivilege(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToRollback && (
        <EuiPortal>
          <AgentRollbackModal
            agents={[agentToRollback]}
            agentCount={1}
            onClose={() => {
              setAgentToRollback(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToRestart && (
        <EuiPortal>
          <AgentRestartModal
            agents={[agentToRestart]}
            agentCount={1}
            onClose={() => {
              setAgentToRestart(undefined);
              refreshAgents();
            }}
          />
        </EuiPortal>
      )}
      {agentToViewJson && (
        <EuiPortal>
          <AgentDetailsJsonFlyout
            agent={agentToViewJson}
            onClose={() => setAgentToViewJson(undefined)}
          />
        </EuiPortal>
      )}
      {agentToViewPolicy && agentToViewPolicy.policy_id && (
        <EuiPortal>
          <AgentPolicyYamlFlyout
            policyId={agentToViewPolicy.policy_id}
            revision={agentToViewPolicy.policy_revision}
            onClose={() => setAgentToViewPolicy(undefined)}
          />
        </EuiPortal>
      )}
      {showUnhealthyCallout && (
        <>
          {cloud?.deploymentUrl ? (
            <FleetServerCloudUnhealthyCallout deploymentUrl={cloud.deploymentUrl} />
          ) : (
            <FleetServerOnPremUnhealthyCallout onClickAddFleetServer={onClickAddFleetServer} />
          )}
          <EuiSpacer size="l" />
        </>
      )}
      {canShowMissingEncryptionKeyCallout && (
        <>
          <FleetServerMissingEncryptionKeyCallout onClickHandler={dismissEncryptionKeyCallout} />
          <EuiSpacer size="l" />
        </>
      )}
      {shouldDisplayAgentSoftLimit && (
        <>
          <AgentSoftLimitCallout />
          <EuiSpacer size="l" />
        </>
      )}
      {/* Search and filter bar */}
      <SearchAndFilterBar
        agentPolicies={allAgentPolicies}
        draftKuery={draftKuery}
        onDraftKueryChange={setDraftKuery}
        onSubmitSearch={onSubmitSearch}
        selectedAgentPolicies={selectedAgentPolicies}
        onSelectedAgentPoliciesChange={onSelectedAgentPoliciesChange}
        selectedStatus={selectedStatus}
        onSelectedStatusChange={onSelectedStatusChange}
        showUpgradeable={showUpgradeable}
        onShowUpgradeableChange={setShowUpgradeable}
        tags={allTags ?? []}
        selectedTags={selectedTags}
        onSelectedTagsChange={setSelectedTags}
        nAgentsInTable={nAgentsInTable}
        totalInactiveAgents={totalInactiveAgents}
        totalManagedAgentIds={totalManagedAgentIds}
        selectionMode={selectionMode}
        currentQuery={kuery}
        selectedAgents={selectedAgents}
        refreshAgents={refreshAgents}
        onClickAddAgent={() => setEnrollmentFlyoutState({ isOpen: true })}
        onClickAddFleetServer={onClickAddFleetServer}
        onClickAddCollector={() => setAddCollectorFlyoutOpen(true)}
        agentsOnCurrentPage={agentsOnCurrentPage}
        onClickAgentActivity={onClickAgentActivity}
        shouldShowAgentActivityTour={showAgentActivityTour}
        latestAgentActionErrors={latestAgentActionErrors.length}
        scheduledActionsCount={scheduledActionsCount}
        scheduledActionsCapped={scheduledActionsCapped}
        sortField={sort.field}
        sortOrder={sort.direction}
        unsupportedMigrateAgents={unsupportedMigrateAgents}
        unsupportedPrivilegeLevelChangeAgents={unsupportedPrivilegeLevelChangeAgents}
        selectionHasFleetServer={selectionHasFleetServer}
      />
      <EuiSpacer size="m" />
      {isAgentListOverviewEnabled && (
        <>
          <FleetInsightsPanel
            kuery={kuery}
            statusFreeKuery={kueryWithoutStatus}
            showInactive={showInactive}
            showAgentless={showAgentless}
            agentPolicies={allAgentPolicies}
            isCollapsed={insightsCollapsed}
            onToggleCollapsed={() => setInsightsCollapsed(!insightsCollapsed)}
            onAction={onInsightAction}
            selectedTileId={activeInsightId}
            isUsingFilter={isUsingFilter}
            onResetFilters={clearFilters}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {/* In the list, the toggle shares the row of the number of agents */}
      {isAgentListOverviewEnabled && viewMode === 'byVersion' && (
        <>
          <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
            <EuiFlexItem grow={false}>
              <AgentListViewToggle viewMode={viewMode} onChange={setViewMode} />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
        </>
      )}
      {viewMode === 'byVersion' ? (
        <AgentVersionGroupedView
          kuery={kuery}
          showInactive={showInactive}
          showAgentless={showAgentless}
          showUpgradeable={showUpgradeable}
          agentPoliciesIndexedById={allAgentPoliciesIndexedById}
          onShowInList={onShowVersionInList}
          onViewAgentActivity={onClickAgentActivity}
          behindLatestOnly={behindLatestOnly}
          onBehindLatestOnlyChange={setBehindLatestOnly}
        />
      ) : (
        <>
          {/* Agent total, bulk actions and status bar */}
          <AgentTableHeader
            totalAgents={nAgentsInTable}
            totalManagedAgents={totalManagedAgentIds.length || 0}
            agentStatus={agentsStatus}
            selectableAgents={agentsOnCurrentPage?.filter(isAgentSelectable).length || 0}
            managedAgentsOnCurrentPage={managedAgentsOnCurrentPage}
            selectionMode={selectionMode}
            setSelectionMode={setSelectionMode}
            selectedAgents={selectedAgents}
            setSelectedAgents={(newAgents: Agent[]) => {
              setSelectedAgents(newAgents);
              setSelectionMode('manual');
            }}
            clearFilters={clearFilters}
            isUsingFilter={isUsingFilter}
            hideStatusLegend={isAgentListOverviewEnabled}
            endContent={
              isAgentListOverviewEnabled ? (
                <AgentListViewToggle viewMode={viewMode} onChange={setViewMode} />
              ) : undefined
            }
          />
          <EuiSpacer size="s" />
          {/* Agent list table */}
          <AgentListTable
            agents={agentsOnCurrentPage}
            sortField={sort.field}
            sortOrder={sort.direction}
            isLoading={isLoading}
            agentPoliciesIndexedById={agentPoliciesIndexedById}
            renderActions={renderActions}
            onSelectionChange={onSelectionChange}
            selected={selectedAgents}
            showUpgradeable={showUpgradeable}
            onTableChange={onTableChange}
            pagination={{
              currentPage: page.index + 1, // Convert from 0-based to 1-based
              pageSize: page.size,
            }}
            pageSizeOptions={pageSizeOptions}
            totalAgents={Math.min(nAgentsInTable, SO_SEARCH_LIMIT)}
            isUsingFilter={isUsingFilter}
            setEnrollmentFlyoutState={setEnrollmentFlyoutState}
            clearFilters={clearFilters}
            queryHasChanged={queryHasChanged}
          />
        </>
      )}
      <EuiSpacer size="l" />
    </>
  );
};
