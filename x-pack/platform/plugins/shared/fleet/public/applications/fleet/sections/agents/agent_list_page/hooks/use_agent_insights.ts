/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';

import { agentStatusesToSummary } from '../../../../../../../common/services';
import { sendGetAgentsForRq } from '../../../../hooks';
import { removeVersionSuffixFromPolicyId } from '../../../../../../../common/services/version_specific_policies_utils';
import type { AgentPolicy } from '../../../../types';
import { countAgentsBehind, combineKuery } from '../utils/group_agent_versions';
import type { InsightCounts } from '../utils/insight_signals';
import {
  buildHostedKuery,
  buildInsightTiles,
  buildOutOfSyncKuery,
  FAILED_UPGRADES_KUERY,
  ROLLBACK_AVAILABLE_KUERY,
  ROLLED_BACK_UPGRADES_KUERY,
  STUCK_UPGRADES_KUERY,
} from '../utils/insight_signals';

import { useAgentVersionSummary } from './use_agent_version_summary';

const REFRESH_INTERVAL_MS = 30000;

/**
 * Loads what the fleet insights panel shows, for the agents matching the search and filters of the
 * list. The version counts come from the version summary, which is shared with the "By version"
 * view, so the two never ask for it twice. The rest are counts of agents, each on stored fields only.
 */
export function useAgentInsights({
  kuery,
  statusFreeKuery,
  showInactive,
  showAgentless,
  agentPolicies,
  isRollbackEnabled = false,
  enabled = true,
}: {
  kuery?: string;
  /** The search and filters of the list, but the Status filter: the counts by status do not follow it. */
  statusFreeKuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  agentPolicies: AgentPolicy[];
  /** Whether agents can be rolled back: the feature is on and the license allows it. */
  isRollbackEnabled?: boolean;
  enabled?: boolean;
}) {
  const versionSummary = useAgentVersionSummary({ kuery, showInactive, showAgentless, enabled });

  // Only the policies that have agents can have agents behind them. Looking at every policy made
  // a query too long to send when a fleet has hundreds of policies.
  const { agentPolicyIds } = versionSummary;
  const outOfSyncKuery = useMemo(() => {
    const policiesWithAgents = new Set(agentPolicyIds.map(removeVersionSuffixFromPolicyId));
    return buildOutOfSyncKuery(agentPolicies.filter((policy) => policiesWithAgents.has(policy.id)));
  }, [agentPolicies, agentPolicyIds]);

  // The agents on hosted policies: Fleet manages them, most actions are not available for them
  const hostedKuery = useMemo(() => {
    const policiesWithAgents = new Set(agentPolicyIds.map(removeVersionSuffixFromPolicyId));
    return buildHostedKuery(
      agentPolicies
        .filter((policy) => policy.is_managed && policiesWithAgents.has(policy.id))
        .map((policy) => policy.id)
    );
  }, [agentPolicies, agentPolicyIds]);

  const countsQuery = useQuery(
    [
      'agent-insights',
      kuery ?? '',
      showInactive,
      showAgentless,
      outOfSyncKuery,
      hostedKuery,
      isRollbackEnabled,
    ],
    async () => {
      const countAgents = async (clause: string, { allowEmpty = false } = {}) =>
        clause || allowEmpty
          ? (
              await sendGetAgentsForRq({
                perPage: 0,
                kuery: combineKuery(kuery, clause),
                showInactive,
                showAgentless,
              })
            ).total
          : 0;

      const [
        failedUpgrades,
        rolledBackUpgrades,
        stuckUpgrades,
        rollbackAvailable,
        outOfSync,
        hostedAgents,
        userManagedAgents,
      ] = await Promise.all([
        countAgents(FAILED_UPGRADES_KUERY),
        countAgents(ROLLED_BACK_UPGRADES_KUERY),
        countAgents(STUCK_UPGRADES_KUERY),
        isRollbackEnabled ? countAgents(ROLLBACK_AVAILABLE_KUERY) : 0,
        countAgents(outOfSyncKuery),
        countAgents(hostedKuery),
        // Without hosted policies, all the agents are managed by the user
        countAgents(hostedKuery ? `not ${hostedKuery}` : '', { allowEmpty: true }),
      ]);

      return {
        failedUpgrades,
        rolledBackUpgrades,
        stuckUpgrades,
        rollbackAvailable,
        outOfSync,
        hostedAgents,
        userManagedAgents,
      };
    },
    {
      // The policies to look at come with the version summary
      enabled: enabled && versionSummary.isSuccess,
      keepPreviousData: true,
      refetchInterval: REFRESH_INTERVAL_MS,
      retry: 1,
    }
  );

  // The agents by status, whatever the Status filter of the list: the tiles are how to pick a
  // status, so they must keep showing the other ones. Inactive agents are counted too, although
  // the list hides them by default.
  const statusesQuery = useQuery(
    ['agent-insights-statuses', statusFreeKuery ?? '', showAgentless],
    async () => {
      const response = await sendGetAgentsForRq({
        perPage: 0,
        kuery: statusFreeKuery ? statusFreeKuery : undefined,
        showInactive: true,
        showAgentless,
        getStatusSummary: true,
      });
      const summary = agentStatusesToSummary(response.statusSummary as any);
      return {
        enrolled: response.total,
        healthy: summary.healthy,
        unhealthy: summary.unhealthy,
        offline: summary.offline,
        updating: summary.updating,
        inactive: summary.inactive,
      };
    },
    { enabled, keepPreviousData: true, refetchInterval: REFRESH_INTERVAL_MS, retry: 1 }
  );

  const { groups } = versionSummary;
  const counts: InsightCounts | undefined = useMemo(() => {
    if (!countsQuery.data || !statusesQuery.data) {
      return undefined;
    }
    const behindGroups = groups.filter((group) => group.behindTotal > 0);
    return {
      ...countsQuery.data,
      statuses: statusesQuery.data,
      outOfSyncKuery,
      hostedKuery,
      behindAgents: countAgentsBehind(groups),
      behindVersions: behindGroups.length,
      oldestBehindVersion: behindGroups[behindGroups.length - 1]?.label,
    };
  }, [countsQuery.data, statusesQuery.data, groups, outOfSyncKuery, hostedKuery]);

  const tiles = useMemo(() => (counts ? buildInsightTiles(counts) : []), [counts]);

  return {
    tiles,
    /** The enrolled agents the status tiles count. */
    enrolledAgents: statusesQuery.data?.enrolled ?? 0,
    isLoading:
      versionSummary.isLoading ||
      statusesQuery.isLoading ||
      (versionSummary.isSuccess && countsQuery.isLoading),
    // Tiles that were loaded stay when a refresh fails: only an error with nothing to show counts
    isError: (versionSummary.isError || countsQuery.isError || statusesQuery.isError) && !counts,
  };
}
