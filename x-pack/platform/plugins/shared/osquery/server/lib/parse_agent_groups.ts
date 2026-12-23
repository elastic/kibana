/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash';
import { escapeQuotes } from '@kbn/es-query';
import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import {
  AGENTS_INDEX,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  buildPolicyIdsOrVariantsKuery,
} from '@kbn/fleet-plugin/common';
import type { SortResults } from '@elastic/elasticsearch/lib/api/types';
import { OSQUERY_INTEGRATION_NAME } from '../../common';
import { stripPolicyIdVersionSuffix } from '../../common/utils/strip_policy_id_version_suffix';
import type { OsqueryAppContext } from './osquery_app_context_services';

export interface AgentSelection {
  agents?: string[];
  allAgentsSelected?: boolean;
  platformsSelected?: string[];
  policiesSelected?: string[];
  spaceId: string;
}

export interface ParsedAgentSelection {
  /** Unique ids of the agents the query may be dispatched to. */
  agentIds: string[];
  /** Explicitly requested agents that exist in the space but whose policy has no Osquery Manager integration. */
  ineligibleAgentIds: string[];
}

const PER_PAGE = 9000;

export const aggregateResults = async (
  generator: (
    page: number,
    perPage: number,
    searchAfter?: SortResults,
    pitId?: string
  ) => Promise<{ results: string[]; total: number; searchAfter?: SortResults; pitId?: string }>,
  esClient: ElasticsearchClient,
  context: OsqueryAppContext
) => {
  let results: string[];
  const { results: initialResults, total } = await generator(1, PER_PAGE);
  const totalPages = Math.ceil(total / PER_PAGE);
  if (totalPages === 1) {
    // One page only, no need for PIT
    results = initialResults;
  } else {
    let pitId = (
      await esClient.openPointInTime({
        index: AGENTS_INDEX,
        keep_alive: '10m',
      })
    ).id;
    let currentSort: SortResults | undefined;
    // Refetch first page with PIT
    const {
      results: pitInitialResults,
      searchAfter,
      pitId: returnedPitId,
    } = await generator(
      1,
      PER_PAGE,
      currentSort, // No searchAfter for first page, its built based on first page results
      pitId
    );
    results = pitInitialResults;
    currentSort = searchAfter;
    pitId = returnedPitId ?? pitId;
    let currPage = 2;
    while (currPage <= totalPages) {
      const {
        results: additionalResults,
        searchAfter: additionalSearchAfter,
        pitId: additionalPitId,
      } = await generator(currPage++, PER_PAGE, currentSort, pitId);
      results.push(...additionalResults);
      currentSort = additionalSearchAfter;
      pitId = additionalPitId ?? pitId;
    }

    try {
      await esClient.closePointInTime({ id: pitId });
    } catch (error) {
      context.logFactory
        .get()
        .warn(`Error closing point in time with id: ${pitId}. Error: ${error.message}`);
    }
  }

  return uniq<string>(results);
};

/**
 * Parses agent selection criteria and returns a deduplicated array of agent IDs.
 *
 * This function handles three types of agent selection:
 * 1. All agents (filtered by online status and Osquery policy)
 * 2. Agents filtered by platform and/or policy
 * 3. Explicitly specified agent IDs
 *
 * @param soClient - SavedObjects client for accessing package policies
 * @param esClient - Elasticsearch client for PIT-based pagination
 * @param context - Osquery app context with services and logging
 * @param agentSelection - Agent selection criteria
 * @returns The unique agent IDs that match the selection criteria, plus the explicitly
 * requested IDs excluded because their policy has no Osquery Manager integration
 *
 * @remarks
 * **Agent resolution**:
 *
 * 1. **Filtered selections (all agents / platform / policy)** are resolved through
 *    Fleet's `listAgents` API (via `asInternalScopedUser(spaceId)`) with filters for
 *    online status and Osquery policy. These results are not re-validated, which
 *    avoids Fleet's `getByIds` `max_result_window` limit (default 10,000) on large
 *    agent sets.
 *
 * 2. **Explicit agent IDs** are resolved through the same `agentService` via
 *    `getByIds`, consistent with the filtered paths. The lookup is bounded by the
 *    caller-supplied IDs, so it does not reach the `max_result_window` limit that
 *    applies to large filtered selections. Like the filtered selections, they are kept
 *    only when the agent's policy (version suffix stripped) has an Osquery Manager
 *    integration. Agent status is not checked. When the package policy service is
 *    unavailable the filter is skipped.
 */
export const parseAgentSelection = async (
  soClient: SavedObjectsClientContract,
  esClient: ElasticsearchClient,
  context: OsqueryAppContext,
  agentSelection: AgentSelection
): Promise<ParsedAgentSelection> => {
  const selectedAgents: Set<string> = new Set();
  const addAgent = selectedAgents.add.bind(selectedAgents);
  const ineligibleAgentIds = new Set<string>();
  const {
    allAgentsSelected = false,
    platformsSelected = [],
    policiesSelected = [],
    agents = [],
  } = agentSelection;
  const agentService = context.service
    .getAgentService()
    ?.asInternalScopedUser(agentSelection.spaceId);
  const packagePolicyService = context.service.getPackagePolicyService();
  // Explicitly allow only online and degraded agents for Osquery queries
  // - online: Agent is healthy and checking in regularly
  // - degraded: Agent is checking in but has issues with other integrations
  const kueryFragments: string[] = ['(status:online OR status:degraded)'];
  let osqueryPolicyIds: Set<string> | undefined;

  if (agentService && packagePolicyService) {
    const osqueryPolicies = await aggregateResults(
      async (page, perPage) => {
        const { items, total } = await packagePolicyService.list(soClient, {
          kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:${OSQUERY_INTEGRATION_NAME}`,
          perPage,
          page,
        });

        return { results: items.flatMap((it) => it.policy_ids), total };
      },
      esClient,
      context
    );
    osqueryPolicyIds = new Set(osqueryPolicies);
    kueryFragments.push(buildPolicyIdsOrVariantsKuery(osqueryPolicies));
    if (allAgentsSelected) {
      const kuery = kueryFragments.join(' and ');
      const fetchedAgents = await aggregateResults(
        async (page, perPage, searchAfter?: SortResults, pitId?: string) => {
          const res = await agentService.listAgents({
            ...(searchAfter ? { searchAfter } : {}),
            ...(pitId ? { pitId } : {}),
            perPage,
            page,
            kuery,
            showInactive: false,
          });

          return {
            results: res.agents.map((agent) => agent.id),
            total: res.total,
            searchAfter:
              res.agents.length > 0 && res.agents[res.agents.length - 1].sort
                ? res.agents[res.agents.length - 1].sort
                : undefined,
            pitId: res.pit,
          };
        },
        esClient,
        context
      );
      fetchedAgents.forEach(addAgent);
    } else {
      if (platformsSelected.length > 0 || policiesSelected.length > 0) {
        const groupFragments = [];
        if (platformsSelected.length) {
          // Quoted: a bare `and` / `or` / `not` platform value would be read as a KQL operator.
          const platformValues = platformsSelected.map((platform) => `"${escapeQuotes(platform)}"`);
          groupFragments.push(`local_metadata.os.platform:(${platformValues.join(' or ')})`);
        }

        if (policiesSelected.length) {
          groupFragments.push(buildPolicyIdsOrVariantsKuery(policiesSelected));
        }

        kueryFragments.push(`(${groupFragments.join(' or ')})`);
        const kuery = kueryFragments.join(' and ');
        const fetchedAgents = await aggregateResults(
          async (page, perPage, searchAfter?: SortResults, pitId?: string) => {
            const res = await agentService.listAgents({
              ...(searchAfter ? { searchAfter } : {}),
              ...(pitId ? { pitId } : {}),
              perPage,
              page,
              kuery,
              showInactive: false,
            });

            return {
              results: res.agents.map((agent) => agent.id),
              total: res.total,
              searchAfter:
                res.agents.length > 0 && res.agents[res.agents.length - 1].sort
                  ? res.agents[res.agents.length - 1].sort
                  : undefined,
              pitId: res.pit,
            };
          },
          esClient,
          context
        );
        fetchedAgents.forEach(addAgent);
      }
    }
  }

  if (agents.length && agentService) {
    // Resolve explicitly provided agent IDs through the same agent service used by
    // the filtered selections above. The lookup is bounded by the caller-supplied
    // IDs, so it does not reach the result-window limit that applies to large sets.
    const requestedAgents = await agentService.getByIds(agents, { ignoreMissing: true });
    if (!osqueryPolicyIds) {
      context.logFactory
        .get()
        .debug(
          'Package policy service unavailable; explicit agent ids are not checked for Osquery Manager'
        );
    }

    requestedAgents.forEach((agent) => {
      if (
        !osqueryPolicyIds ||
        (agent.policy_id && osqueryPolicyIds.has(stripPolicyIdVersionSuffix(agent.policy_id)))
      ) {
        addAgent(agent.id);
      } else {
        ineligibleAgentIds.add(agent.id);
      }
    });
  }

  return {
    agentIds: Array.from(selectedAgents),
    ineligibleAgentIds: Array.from(ineligibleAgentIds),
  };
};
