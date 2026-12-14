/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useQuery } from '@kbn/react-query';

import { sendGetAgentsForRq, sendGetAllFleetServerAgents } from '../../../../hooks';
import { buildPolicyBaseIdsWithFallbackKuery } from '../../../../../../../common/services';
import { removeVersionSuffixFromPolicyId } from '../../../../../../../common/services/version_specific_policies_utils';
import { AGENTS_PREFIX } from '../../../../constants';
import type { AgentPolicy } from '../../../../types';
import { countAgentsBehind, combineKuery } from '../utils/group_agent_versions';
import type { InsightCounts } from '../utils/insight_signals';
import {
  buildInsightTiles,
  buildOutOfSyncKuery,
  FAILED_UPGRADES_KUERY,
  LONG_OFFLINE_KUERY,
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
  showInactive,
  showAgentless,
  agentPolicies,
  enabled = true,
}: {
  kuery?: string;
  showInactive: boolean;
  showAgentless: boolean;
  agentPolicies: AgentPolicy[];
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

  const countsQuery = useQuery(
    ['agent-insights', kuery ?? '', showInactive, showAgentless, outOfSyncKuery],
    async () => {
      const countAgents = async (clause: string) =>
        clause
          ? (
              await sendGetAgentsForRq({
                perPage: 0,
                kuery: combineKuery(kuery, clause),
                showInactive,
                showAgentless,
              })
            ).total
          : 0;

      const [failedUpgrades, stuckUpgrades, outOfSync, offline] = await Promise.all([
        countAgents(FAILED_UPGRADES_KUERY),
        countAgents(STUCK_UPGRADES_KUERY),
        countAgents(outOfSyncKuery),
        countAgents(LONG_OFFLINE_KUERY),
      ]);

      let oldestOfflineCheckin: string | undefined;
      if (offline > 0) {
        const oldest = await sendGetAgentsForRq({
          perPage: 1,
          kuery: combineKuery(kuery, LONG_OFFLINE_KUERY),
          sortField: 'last_checkin',
          sortOrder: 'asc',
          showInactive,
          showAgentless,
        });
        oldestOfflineCheckin = oldest.items[0]?.last_checkin;
      }

      return { failedUpgrades, stuckUpgrades, outOfSync, offline, oldestOfflineCheckin };
    },
    {
      // The policies to look at come with the version summary
      enabled: enabled && versionSummary.isSuccess,
      keepPreviousData: true,
      refetchInterval: REFRESH_INTERVAL_MS,
      retry: 1,
    }
  );

  // The Fleet Servers do not follow the filters of the list: their health is the one of the fleet
  const fleetServerQuery = useQuery(
    ['agent-insights-fleet-server'],
    async () => {
      const { allFleetServerAgents } = await sendGetAllFleetServerAgents();
      const agents = allFleetServerAgents ?? [];
      const policyIds = [
        ...new Set(
          agents.flatMap((agent) =>
            agent.policy_id ? [removeVersionSuffixFromPolicyId(agent.policy_id)] : []
          )
        ),
      ];
      return {
        total: agents.length,
        online: agents.filter((agent) => agent.status === 'online').length,
        kuery:
          policyIds.length > 0
            ? buildPolicyBaseIdsWithFallbackKuery(
                policyIds,
                `${AGENTS_PREFIX}.policy_base_id`,
                `${AGENTS_PREFIX}.policy_id`
              )
            : '',
      };
    },
    { enabled, refetchInterval: REFRESH_INTERVAL_MS }
  );

  const { groups } = versionSummary;
  const counts: InsightCounts | undefined = useMemo(() => {
    if (!countsQuery.data) {
      return undefined;
    }
    const behindGroups = groups.filter((group) => group.behindTotal > 0);
    return {
      ...countsQuery.data,
      outOfSyncKuery,
      // Error and degraded agents, from the status counts of the version summary
      unhealthy: groups.reduce(
        (sum, group) => sum + group.statusSummary.error + group.statusSummary.degraded,
        0
      ),
      behindAgents: countAgentsBehind(groups),
      behindVersions: behindGroups.length,
      oldestBehindVersion: behindGroups[behindGroups.length - 1]?.label,
      fleetServer: fleetServerQuery.data,
    };
  }, [countsQuery.data, groups, outOfSyncKuery, fleetServerQuery.data]);

  const tiles = useMemo(() => (counts ? buildInsightTiles(counts) : []), [counts]);

  return {
    tiles,
    totalAgents: versionSummary.totalAgents,
    isLoading: versionSummary.isLoading || (versionSummary.isSuccess && countsQuery.isLoading),
    // Tiles that were loaded stay when a refresh fails: only an error with nothing to show counts
    isError: (versionSummary.isError || countsQuery.isError) && !counts,
  };
}
