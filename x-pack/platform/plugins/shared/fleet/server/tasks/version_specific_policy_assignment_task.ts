/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  ElasticsearchClient,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import type { LoggerFactory } from '@kbn/core/server';
import { errors } from '@elastic/elasticsearch';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { escapeQuotes } from '@kbn/es-query';
import { coerce } from 'semver';
import pMap from 'p-map';

import type { AgentPolicy } from '../../common/types';
import { AGENT_POLICY_SAVED_OBJECT_TYPE } from '../constants';
import { agentPolicyService, appContextService, packagePolicyService } from '../services';
import { getPackageInfo } from '../services/epm/packages';
import { getAgentTemplateAssetsMap } from '../services/epm/packages/get';
import {
  getVariantAgentsKuery,
  getVariantPolicyIdsFromAgentsWithoutBaseId,
  deleteVersionSpecificFleetServerPolicies,
  deleteVersionSpecificFleetServerPoliciesForVersions,
  getAgentCountsForVariantPolicyIds,
  getAgentVersionsForVersionSpecificPolicies,
  hasAgentVersionConditionInInputTemplate,
} from '../services/utils/version_specific_policies';
import { fetchAllAgentsByKuery, getAgentsByKuery } from '../services/agents';
import { reassignAgents } from '../services/agents/reassign';
import { splitVersionSuffixFromPolicyId } from '../../common/services/version_specific_policies_utils';
import {
  AGENT_POLICY_INDEX,
  AGENT_POLICY_VERSION_SEPARATOR,
  AGENTS_INDEX,
} from '../../common/constants';

import { throwIfAborted } from './utils';

export const TYPE = 'fleet:version-specific-policy-assignment-task';
export const VERSION = '1.0.0';
const TITLE = 'Fleet version specific policy assignment';
const SCOPE = ['fleet'];
const DEFAULT_INTERVAL = '1m';
const TIMEOUT = '5m';
const AGENT_POLICIES_BATCHSIZE = 500;
const AGENTS_BATCHSIZE = 1000;
const MAX_CONCURRENT_REASSIGNMENTS = 5;
// Upper bound on the number of distinct version-specific policy ids we inspect for orphaned agents
// in a single run. Far above any realistic deployment; a safety valve against unbounded aggregations.
const MAX_VERSION_SPECIFIC_POLICY_BUCKETS = 10000;
// A variant whose .fleet-policies document was written within this window is considered "fresh" and
// is never deleted, even if no agents are assigned to it right now. This atomically closes the
// race with a concurrent deployPolicies call: any racing write stamps a fresh @timestamp
// (agent_policy.ts:1946), which the deleteByQuery range filter excludes without a TOCTOU window.
const STALE_VARIANT_GRACE_MS = 60 * 60 * 1000; // 1 hour
// Distinct `policy_id`s of agents read per request of the mismatched variants query, which pages through all of them.
const POLICY_IDS_PAGE_SIZE = 1000;
// Upper bound of the distinct agent versions read per `policy_id`: the patch versions of one minor version and
// of the few others that are mismatched. A variant with more is read with all its agents.
// The two bounds keep a page of the aggregation, `POLICY_IDS_PAGE_SIZE * (1 + MAX_AGENT_VERSIONS_PER_POLICY_ID)`
// buckets, below the default `search.max_buckets` of 65536, which would fail the search.
const MAX_AGENT_VERSIONS_PER_POLICY_ID = 10;

interface VersionSpecificPolicyAssignmentTaskConfig {
  taskInterval?: string;
}

interface VersionSpecificPolicyAssignmentTaskSetupContract {
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
  logFactory: LoggerFactory;
  config: VersionSpecificPolicyAssignmentTaskConfig;
}

interface VersionSpecificPolicyAssignmentTaskStartContract {
  taskManager: TaskManagerStartContract;
}

// A variant with agents that run another minor version than the one of the variant. `agentVersions` are the
// versions of those agents, or all of them when they are not known.
interface MismatchedVariant {
  policyId: string;
  agentVersions?: string[];
}

interface AgentVersionGroup {
  minorVersion: string;
  agentPolicyId: string;
  agentIds: string[];
}

export class VersionSpecificPolicyAssignmentTask {
  private logger: Logger;
  private wasStarted: boolean = false;
  private taskInterval: string;

  constructor(setupContract: VersionSpecificPolicyAssignmentTaskSetupContract) {
    const { core, taskManager, logFactory, config } = setupContract;
    this.logger = logFactory.get(this.taskId);
    this.taskInterval = config.taskInterval ?? DEFAULT_INTERVAL;

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: TITLE,
        timeout: TIMEOUT,
        createTaskRunner: ({
          taskInstance,
          abortController,
        }: {
          taskInstance: ConcreteTaskInstance;
          abortController: AbortController;
        }) => {
          return {
            run: async () => {
              return this.runTask(taskInstance, core, abortController);
            },
            cancel: async () => {},
          };
        },
      },
    });
  }

  public start = async ({ taskManager }: VersionSpecificPolicyAssignmentTaskStartContract) => {
    if (!taskManager) {
      this.logger.error(
        '[VersionSpecificPolicyAssignmentTask] Missing required service during start'
      );
      return;
    }

    this.wasStarted = true;
    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Started with interval of [${this.taskInterval}]`
    );

    try {
      await taskManager.ensureScheduled({
        id: this.taskId,
        taskType: TYPE,
        scope: SCOPE,
        schedule: {
          interval: this.taskInterval,
        },
        state: {},
        params: { version: VERSION },
      });
    } catch (e) {
      this.logger.error(
        `Error scheduling task VersionSpecificPolicyAssignmentTask, error: ${e.message}`,
        e
      );
    }
  };

  private get taskId(): string {
    return `${TYPE}:${VERSION}`;
  }

  public runTask = async (
    taskInstance: ConcreteTaskInstance,
    core: CoreSetup,
    abortController: AbortController
  ) => {
    if (!appContextService.getExperimentalFeatures().enableVersionSpecificPolicies) {
      this.logger.debug(
        '[VersionSpecificPolicyAssignmentTask] Aborting runTask: version specific policies feature is disabled'
      );
      return;
    }

    if (!this.wasStarted) {
      this.logger.debug(
        '[VersionSpecificPolicyAssignmentTask] Aborting runTask(): task not started yet'
      );
      return;
    }

    // Check that this task is current
    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] Outdated task version: Got [${taskInstance.id}] from task instance. Current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    this.logger.debug('[VersionSpecificPolicyAssignmentTask] runTask() started');

    const [coreStart] = await core.getStartServices();
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();

    try {
      // Track which variant policy ids Phase 1 deployed this run so Phase 2 does not delete
      // them: Phase 1 skips agents already correctly assigned, so a wrongly-deleted variant is
      // never recreated and the agent stays stranded on a missing policy permanently.
      const deployedThisRun = new Set<string>();
      await this.processAgentPoliciesWithVersionConditions(
        esClient,
        soClient,
        abortController,
        deployedThisRun
      );
      await this.reassignAgentsFromOrphanedVersionSpecificPolicies(
        esClient,
        soClient,
        abortController,
        deployedThisRun
      );
      this.endRun('success');
    } catch (err) {
      if (err instanceof errors.RequestAbortedError) {
        this.logger.warn(
          `[VersionSpecificPolicyAssignmentTask] Request aborted due to timeout: ${err}`
        );
        this.endRun();
        return;
      }
      this.logger.error(`[VersionSpecificPolicyAssignmentTask] Error: ${err}`);
      this.endRun('error');
    }
  };

  private endRun(msg: string = '') {
    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] runTask() ended${msg ? ': ' + msg : ''}`
    );
  }

  /**
   * Fetches all agent policies with has_agent_version_conditions flag and processes them
   */
  private async processAgentPoliciesWithVersionConditions(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    abortController: AbortController,
    deployedThisRun: Set<string>
  ) {
    // Fetch agent policies with version conditions in batches
    const agentPolicyFetcher = await agentPolicyService.fetchAllAgentPolicies(soClient, {
      kuery: `${AGENT_POLICY_SAVED_OBJECT_TYPE}.has_agent_version_conditions:true`,
      perPage: AGENT_POLICIES_BATCHSIZE,
      fields: ['id'],
      spaceId: '*',
    });

    for await (const agentPolicyPageResults of agentPolicyFetcher) {
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] Found ${agentPolicyPageResults.length} agent policies with version conditions`
      );

      if (!agentPolicyPageResults.length) {
        this.endRun('Found no agent policies to process');
        return;
      }

      // One query for the page: only the policies that have agents to look at are visited, instead of
      // the agent queries of every policy of every run.
      const candidatesByPolicyId = await this.findPolicyIdsWithCandidateAgents(
        esClient,
        agentPolicyPageResults.map((agentPolicy) => agentPolicy.id),
        abortController
      );
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] ${candidatesByPolicyId.size} of ${agentPolicyPageResults.length} agent policies have agents to assign`
      );

      for (const agentPolicy of agentPolicyPageResults) {
        if (!candidatesByPolicyId.has(agentPolicy.id)) {
          continue;
        }
        throwIfAborted(abortController);
        await this.processAgentPolicyForVersionAssignment(
          esClient,
          soClient,
          agentPolicy,
          abortController,
          deployedThisRun,
          candidatesByPolicyId.get(agentPolicy.id)!
        );
      }
    }
  }

  /**
   * Process a single agent policy to find and reassign agents to version-specific policies
   */
  private async processAgentPolicyForVersionAssignment(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    agentPolicy: AgentPolicy,
    abortController: AbortController,
    deployedThisRun: Set<string>,
    mismatchedVariants: MismatchedVariant[]
  ) {
    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Processing agent policy ${agentPolicy.id}`
    );

    // Find agents that need reassignment to version-specific policies
    const agentVersionGroups = await this.findAgentsNeedingVersionSpecificPolicies(
      esClient,
      soClient,
      agentPolicy.id,
      abortController,
      mismatchedVariants
    );

    if (agentVersionGroups.length === 0) {
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] No agents need reassignment for policy ${agentPolicy.id}`
      );
      return;
    }

    // Create version-specific policies and reassign agents
    await this.createVersionPoliciesAndReassignAgents(
      esClient,
      soClient,
      agentPolicy.id,
      agentVersionGroups,
      abortController,
      deployedThisRun
    );
  }

  /**
   * Which of the given agent policies have agents that `findAgentsNeedingVersionSpecificPolicies` may
   * find, with one search for all of them. Same agents as its query, so that it can skip the others:
   * - active agents on the policy
   * - active agents on a variant that run another minor version than the one of the variant, whenever they
   *   upgraded. They are found with the agent versions per `policy_id`, not by reading the agents, so that
   *   an idle fleet, where every agent is on the matching variant, is not read on every run.
   *
   * The result has the variants with such agents of every agent policy, to look only at those agents.
   * Agents without `policy_base_id` (enrolled by an older fleet-server) are found through their `policy_id`,
   * so that a missing field never hides an agent. Those can be of any agent policy, so the `policy_id`s are
   * paged through rather than truncated. Only exact terms are used, no wildcard or prefix queries.
   */
  private async findPolicyIdsWithCandidateAgents(
    esClient: ElasticsearchClient,
    agentPolicyIds: string[],
    abortController: AbortController
  ): Promise<Map<string, MismatchedVariant[]>> {
    // An agent policy has candidates when it has agents on the policy, or on a mismatched variant
    const candidates = new Map<string, MismatchedVariant[]>();
    const policyIds = new Set(agentPolicyIds);
    if (policyIds.size === 0) {
      return candidates;
    }
    const getVariants = (baseId: string) => {
      const variants = candidates.get(baseId) ?? [];
      candidates.set(baseId, variants);
      return variants;
    };

    let afterKey: Record<string, string> | undefined;
    do {
      throwIfAborted(abortController);
      const response: SearchResponse<
        unknown,
        {
          policy_ids: {
            buckets: Array<{
              key: { policy_id: string };
              agent_versions: { buckets: Array<{ key: string }>; sum_other_doc_count?: number };
            }>;
            after_key?: Record<string, string>;
          };
        }
      > = await esClient.search({
        index: AGENTS_INDEX,
        ignore_unavailable: true,
        size: 0,
        query: {
          bool: {
            filter: [{ term: { active: true } }],
            should: [
              // on the policy
              { terms: { policy_id: agentPolicyIds } },
              // on a variant: matched by the base policy id, or for agents without it, by any `policy_id`
              { terms: { policy_base_id: agentPolicyIds } },
              { bool: { must_not: [{ exists: { field: 'policy_base_id' } }] } },
            ],
            minimum_should_match: 1,
          },
        },
        aggs: {
          policy_ids: {
            composite: {
              size: POLICY_IDS_PAGE_SIZE,
              sources: [{ policy_id: { terms: { field: 'policy_id' } } }],
              ...(afterKey ? { after: afterKey } : {}),
            },
            aggs: {
              agent_versions: {
                terms: { field: 'agent.version', size: MAX_AGENT_VERSIONS_PER_POLICY_ID },
              },
            },
          },
        },
      });

      const agg = response.aggregations?.policy_ids;
      for (const bucket of agg?.buckets ?? []) {
        const policyId = bucket.key.policy_id;
        const { baseId, version } = splitVersionSuffixFromPolicyId(policyId);
        if (!policyIds.has(baseId)) {
          continue;
        }
        if (version === null) {
          getVariants(baseId);
          continue;
        }
        if (bucket.agent_versions.sum_other_doc_count) {
          getVariants(baseId).push({ policyId });
          continue;
        }
        // Unparsable versions are never moved, like in `findAgentsNeedingVersionSpecificPolicies`
        const agentVersions = bucket.agent_versions.buckets
          .map(({ key }) => key)
          .filter((agentVersion) => {
            const minorVersion = this.extractMinorVersion(agentVersion);
            return minorVersion !== null && minorVersion !== version;
          });
        if (agentVersions.length > 0) {
          getVariants(baseId).push({ policyId, agentVersions });
        }
      }
      // A composite aggregation returns `after_key` with any bucket: a page that is not full is the last one
      afterKey = (agg?.buckets.length ?? 0) < POLICY_IDS_PAGE_SIZE ? undefined : agg?.after_key;
    } while (afterKey);

    return candidates;
  }

  /**
   * Find agents that need to be assigned/reassigned to version-specific policies
   *
   * Criteria:
   * 1. Agents on parent policy (newly enrolled) that need versioned policy
   * 2. Agents on a versioned policy whose minor version differs from the one of the agent, whenever
   *    the agent upgraded
   *
   * Note: Agents already on the correct versioned policy but with outdated revisions
   * do NOT need reassignment - they will receive policy updates automatically through
   * fleet-server after deployPolicies updates .fleet-policies.
   */
  private async findAgentsNeedingVersionSpecificPolicies(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    agentPolicyId: string,
    abortController: AbortController,
    mismatchedVariants: MismatchedVariant[]
  ): Promise<AgentVersionGroup[]> {
    const agentsByMinorVersion = new Map<string, string[]>();

    // Build the kuery to find agents needing reassignment:
    // 1. Agents on the parent policy (not a versioned policy)
    // 2. Agents on a versioned policy derived from this parent that run another minor version than the one
    //    of their variant, whenever they upgraded

    // Query 1: Agents on parent policy (newly enrolled or need initial assignment)
    const parentPolicyKuery = `policy_id:"${escapeQuotes(agentPolicyId)}"`;

    // Query 2: Agents on a versioned policy derived from this parent that run another minor version than the
    // one of the variant, they need to move to a different versioned policy. On a variant with too many agent
    // versions to tell them apart, all its agents are selected, and the check below tells which ones need to move.
    const versionedPolicyKuery = mismatchedVariants
      .map(({ policyId, agentVersions }) => {
        const onVariant = `policy_id:"${escapeQuotes(policyId)}"`;
        return agentVersions
          ? `(${onVariant} and agent.version:(${agentVersions
              .map((agentVersion) => `"${escapeQuotes(agentVersion)}"`)
              .join(' or ')}))`
          : onVariant;
      })
      .join(' or ');

    // Note: We intentionally do NOT query for agents with outdated policy revisions.
    // Agents already on the correct versioned policy will receive updated revisions
    // automatically through fleet-server after deployPolicies updates .fleet-policies.

    const combinedKuery = `(${parentPolicyKuery})${
      versionedPolicyKuery ? ` OR (${versionedPolicyKuery})` : ''
    }`;

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Searching for agents with kuery: ${combinedKuery}`
    );

    // Without the agent status runtime field (and the inactivity timeouts scan it needs), `showInactive: false`
    // filters on the stored `active:true`: agents that are inactive by timeout are moved too, only the
    // unenrolled ones are not. Moving them is a metadata update, so they never stay on a policy that does not exist.
    // First, check if there are any agents matching our criteria
    const { total } = await getAgentsByKuery(esClient, soClient, {
      kuery: combinedKuery,
      showInactive: false,
      includeStatusRuntimeField: false,
      perPage: 0,
    });

    if (total === 0) {
      return [];
    }

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Found ${total} agents that may need version-specific policy assignment`
    );

    // Fetch agents and group by minor version
    const agentsFetcher = await fetchAllAgentsByKuery(esClient, soClient, {
      kuery: combinedKuery,
      perPage: AGENTS_BATCHSIZE,
      showInactive: false,
      // Only the agent id, policy id and version are read
      includeStatusRuntimeField: false,
      fetchFields: [],
      _source: ['policy_id', 'agent.version'],
    });

    for await (const agentsBatch of agentsFetcher) {
      throwIfAborted(abortController);

      for (const agent of agentsBatch) {
        const agentVersion = agent.agent?.version;
        if (!agentVersion) {
          continue;
        }

        const minorVersion = this.extractMinorVersion(agentVersion);
        if (!minorVersion) {
          continue;
        }

        // Check if agent is already on the correct versioned policy for its version
        const currentPolicyId = agent.policy_id;
        if (currentPolicyId) {
          const { baseId, version: policyVersion } =
            splitVersionSuffixFromPolicyId(currentPolicyId);

          // If agent is on a versioned policy with matching version, skip.
          // We don't check policy_revision here - agents with outdated revisions
          // will receive updates automatically through fleet-server after deployPolicies.
          if (policyVersion === minorVersion && baseId === agentPolicyId) {
            continue;
          }
        }

        // Group agent by minor version
        const existingGroup = agentsByMinorVersion.get(minorVersion);
        if (existingGroup) {
          existingGroup.push(agent.id);
        } else {
          agentsByMinorVersion.set(minorVersion, [agent.id]);
        }
      }
    }

    // Convert map to array of AgentVersionGroup
    const versionGroups: AgentVersionGroup[] = [];
    for (const [minorVersion, agentIds] of agentsByMinorVersion) {
      versionGroups.push({
        minorVersion,
        agentPolicyId,
        agentIds,
      });
    }

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Grouped agents into ${versionGroups.length} version groups for policy ${agentPolicyId}`
    );

    return versionGroups;
  }

  /**
   * Extract minor version from a full version string (e.g., "9.2.1" -> "9.2")
   */
  private extractMinorVersion(version: string): string | null {
    const coercedVersion = coerce(version);
    if (!coercedVersion) {
      return null;
    }
    return `${coercedVersion.major}.${coercedVersion.minor}`;
  }

  /**
   * Create version-specific policies and reassign agents to them
   */
  private async createVersionPoliciesAndReassignAgents(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    parentPolicyId: string,
    agentVersionGroups: AgentVersionGroup[],
    abortController: AbortController,
    deployedThisRun: Set<string>
  ) {
    // Deploy the parent policy with version-specific policies for each version found
    const versionsToCreate = agentVersionGroups.map((group) => group.minorVersion);

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Creating version-specific policies for versions: ${versionsToCreate.join(
        ', '
      )} under parent policy ${parentPolicyId}`
    );

    try {
      // Compile version-specific inputs for package policies with agent version conditions
      const packagePolicies = await packagePolicyService.findAllForAgentPolicy(
        soClient,
        parentPolicyId,
        { spaceIds: ['*'] }
      );

      for (const packagePolicy of packagePolicies) {
        if (!packagePolicy.package) {
          continue;
        }

        const pkgInfo = await getPackageInfo({
          savedObjectsClient: soClient,
          pkgName: packagePolicy.package.name,
          pkgVersion: packagePolicy.package.version,
        });

        const assetsMap = await getAgentTemplateAssetsMap({
          logger: this.logger,
          packageInfo: pkgInfo,
          savedObjectsClient: soClient,
        });

        if (hasAgentVersionConditionInInputTemplate(assetsMap)) {
          this.logger.debug(
            `[VersionSpecificPolicyAssignmentTask] Compiling version-specific inputs for package policy ${packagePolicy.id}`
          );
          // `soClient` is scoped to the default space: read and update the package policy with a
          // client scoped to its own space. https://github.com/elastic/kibana/issues/307864
          await packagePolicyService.compilePackagePolicyForVersions(
            appContextService.getInternalUserSOClientForSpaceId(packagePolicy.spaceIds?.[0]),
            pkgInfo,
            assetsMap,
            packagePolicy,
            versionsToCreate
          );
        }
      }

      // Deploy the agent policy with specific versions
      // This will create the version-specific policies in .fleet-policies index
      const writtenPolicyIds = new Set(
        await agentPolicyService.deployPolicies(soClient, [parentPolicyId], undefined, {
          agentVersions: versionsToCreate,
          spaceId: '*',
        })
      );
      // Only reassign agents to variants that were written: a variant that failed to build or
      // index does not exist in `.fleet-policies`, and agents moved to it would be stranded.
      const deployedVersionGroups = agentVersionGroups.filter(({ minorVersion }) =>
        writtenPolicyIds.has(`${parentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${minorVersion}`)
      );
      const skippedVersions = versionsToCreate.filter(
        (version) => !deployedVersionGroups.some(({ minorVersion }) => minorVersion === version)
      );
      if (skippedVersions.length > 0) {
        this.logger.warn(
          `[VersionSpecificPolicyAssignmentTask] Version-specific policies [${skippedVersions.join(
            ', '
          )}] of ${parentPolicyId} were not deployed, their agents will not be reassigned`
        );
      }
      // Record every variant deployed this run so Phase 2 does not delete them: Phase 1 skips
      // agents already on the correct variant, so a wrongly-deleted variant is never recreated
      // and the agent stays stranded on a missing policy permanently.
      for (const { minorVersion } of deployedVersionGroups) {
        deployedThisRun.add(`${parentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${minorVersion}`);
      }

      // Reassign agents to their version-specific policies
      await pMap(
        deployedVersionGroups,
        async (versionGroup) => {
          throwIfAborted(abortController);
          await this.reassignAgentsToVersionedPolicy(
            esClient,
            soClient,
            versionGroup,
            abortController
          );
        },
        {
          concurrency: MAX_CONCURRENT_REASSIGNMENTS,
        }
      );
    } catch (error) {
      this.logger.error(
        `[VersionSpecificPolicyAssignmentTask] Error creating version-specific policies for ${parentPolicyId}: ${error}`
      );
    }
  }

  /**
   * Reassign agents in a version group to their target versioned policy
   */
  private async reassignAgentsToVersionedPolicy(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    versionGroup: AgentVersionGroup,
    abortController: AbortController
  ) {
    const { minorVersion, agentPolicyId, agentIds } = versionGroup;
    const targetPolicyId = `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${minorVersion}`;

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Reassigning ${agentIds.length} agents to versioned policy ${targetPolicyId}`
    );

    try {
      await reassignAgents(
        soClient,
        esClient,
        {
          agentIds,
          showInactive: true,
          spaceId: '*',
          _internalCrossSpace: true,
        },
        targetPolicyId
      );

      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] Successfully reassigned agents to ${targetPolicyId}`
      );
    } catch (error) {
      this.logger.error(
        `[VersionSpecificPolicyAssignmentTask] Error reassigning agents to ${targetPolicyId}: ${error}`
      );
    }
  }

  /**
   * Reconcile version-specific (variant) `.fleet-policies` documents against the set of versions
   * that actually need them. Two cases:
   *
   * 1. Parent has `has_agent_version_conditions: false` (or the policy was deleted): all variant
   *    documents are stale. Reassign any remaining agents back to the base policy, then delete all
   *    variant documents. This is the pre-existing path, unchanged.
   *
   * 2. Parent still has `has_agent_version_conditions: true`: the parent is healthy but individual
   *    per-version variants may have become stale (e.g. `#9.2` once Kibana moved on and every
   *    enrolled agent upgraded). Delete variants that are outside the default bounded set AND have
   *    zero agents assigned, subject to a grace window so any racing deploy is not caught mid-flight.
   *    See https://github.com/elastic/kibana/issues/283077 (Half A).
   */
  private async reassignAgentsFromOrphanedVersionSpecificPolicies(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    abortController: AbortController,
    deployedThisRun: Set<string>
  ) {
    // Enumerate the distinct policy ids present in `.fleet-policies` via a terms aggregation with a
    // max(@timestamp) sub-aggregation. Driving from .fleet-policies is cheaper than scanning
    // .fleet-agents (one set of docs per policy, not per agent) and correctly cleans up variants
    // even after every agent has moved off them.
    const policiesResponse = await esClient.search<
      unknown,
      {
        variant_policies: {
          buckets: Array<{ key: string; last_written: { value: number | null } }>;
          sum_other_doc_count: number;
        };
      }
    >({
      index: AGENT_POLICY_INDEX,
      ignore_unavailable: true,
      size: 0,
      aggs: {
        variant_policies: {
          terms: { field: 'policy_id', size: MAX_VERSION_SPECIFIC_POLICY_BUCKETS },
          aggs: {
            last_written: { max: { field: '@timestamp' } },
          },
        },
      },
    });

    const variantPoliciesAgg = policiesResponse.aggregations?.variant_policies;
    const buckets = variantPoliciesAgg?.buckets ?? [];
    // Agents on a versioned `policy_id` without `policy_base_id` (enrolled by a downlevel
    // fleet-server after the last backfill). Their variant document may already be gone, in which
    // case the parent would never be visited via `.fleet-policies` alone.
    const agentOnlyVariantIdsByParent = await getVariantPolicyIdsFromAgentsWithoutBaseId(
      esClient,
      abortController.signal
    );
    if (buckets.length === 0 && agentOnlyVariantIdsByParent.size === 0) {
      return;
    }
    if (variantPoliciesAgg?.sum_other_doc_count) {
      this.logger.warn(
        `[VersionSpecificPolicyAssignmentTask] More than ${MAX_VERSION_SPECIFIC_POLICY_BUCKETS} policies in .fleet-policies; some version-specific policies will be checked for orphaned assignments on a later run`
      );
    }

    // Partition buckets into variant vs base, preserving last-written timestamp.
    interface VariantBucket {
      policyId: string;
      baseId: string;
      version: string;
      lastWritten: number;
    }
    const variantBuckets: VariantBucket[] = [];
    const basePolicyIdSet = new Set<string>();
    for (const bucket of buckets) {
      const { baseId, version } = splitVersionSuffixFromPolicyId(bucket.key);
      if (version === null) continue;
      variantBuckets.push({
        policyId: bucket.key,
        baseId,
        version,
        lastWritten: bucket.last_written.value ?? 0,
      });
      basePolicyIdSet.add(baseId);
    }
    for (const baseId of agentOnlyVariantIdsByParent.keys()) {
      basePolicyIdSet.add(baseId);
    }
    if (variantBuckets.length === 0 && basePolicyIdSet.size === 0) {
      return;
    }

    const basePolicyIds = [...basePolicyIdSet];
    const parentPolicies = await agentPolicyService.getByIds(
      soClient,
      basePolicyIds.map((id) => ({ id, spaceId: '*' })),
      { fields: ['id', 'has_agent_version_conditions'], ignoreMissing: true }
    );
    const parentPoliciesById = new Map(parentPolicies.map((p) => [p.id, p]));

    // Split parents into the two cases.
    const noConditionParentIds = new Set<string>();
    const withConditionParentIds = new Set<string>();
    for (const id of basePolicyIds) {
      const parent = parentPoliciesById.get(id);
      if (!parent) continue; // deleted policy — handled by the agent policy deletion flow
      if (parent.has_agent_version_conditions) {
        withConditionParentIds.add(id);
      } else {
        noConditionParentIds.add(id);
      }
    }

    // Case 1: parent no longer has version conditions — reassign all agents and delete all variants.
    if (noConditionParentIds.size > 0) {
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] Found ${noConditionParentIds.size} agent policies with orphaned version-specific assignments to clean up`
      );
      for (const parentPolicyId of noConditionParentIds) {
        throwIfAborted(abortController);
        await this.reassignOrphanedAgentsToBasePolicy(
          esClient,
          soClient,
          parentPolicyId,
          abortController,
          agentOnlyVariantIdsByParent.get(parentPolicyId)
        );
      }
    }

    // Case 2: parent still has version conditions but individual variants may be stale.
    if (withConditionParentIds.size > 0) {
      throwIfAborted(abortController);
      await this.deleteStaleVariantsForActiveParents(
        esClient,
        soClient,
        variantBuckets.filter((b) => withConditionParentIds.has(b.baseId)),
        deployedThisRun,
        abortController
      );
    }
  }

  /**
   * For parent policies that still have `has_agent_version_conditions: true`, delete any variant
   * documents that are outside the default bounded set AND have zero agents assigned AND were last
   * written more than STALE_VARIANT_GRACE_MS ago. See https://github.com/elastic/kibana/issues/283077
   */
  private async deleteStaleVariantsForActiveParents(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    variantBuckets: Array<{
      policyId: string;
      baseId: string;
      version: string;
      lastWritten: number;
    }>,
    deployedThisRun: Set<string>,
    abortController: AbortController
  ) {
    const boundedSet = new Set(await getAgentVersionsForVersionSpecificPolicies());
    const now = Date.now();
    const writtenBeforeThreshold = now - STALE_VARIANT_GRACE_MS;

    // Filter to candidates: outside the bounded set, not deployed this run, and older than GRACE.
    const candidates = variantBuckets.filter(
      (b) =>
        !boundedSet.has(b.version) &&
        !deployedThisRun.has(b.policyId) &&
        b.lastWritten < writtenBeforeThreshold
    );
    if (candidates.length === 0) {
      return;
    }

    // Check which candidates actually have agents (including inactive) to avoid deleting a variant
    // an agent still references. The @timestamp range in the deleteByQuery also closes this race
    // atomically, but the pre-check avoids the ES write for the common case where agents remain.
    const candidatePolicyIds = candidates.map((c) => c.policyId);
    const agentCounts = await getAgentCountsForVariantPolicyIds(esClient, candidatePolicyIds);

    const toDelete = candidates
      .filter((c) => (agentCounts.get(c.policyId) ?? 0) === 0)
      .map((c) => c.policyId);

    if (toDelete.length === 0) {
      return;
    }

    this.logger.info(
      `[VersionSpecificPolicyAssignmentTask] Deleting ${
        toDelete.length
      } stale version-specific variant document(s) for active parents: ${toDelete.join(', ')}`
    );

    throwIfAborted(abortController);
    const writtenBefore = new Date(writtenBeforeThreshold).toISOString();
    await deleteVersionSpecificFleetServerPoliciesForVersions(esClient, toDelete, {
      writtenBefore,
    });

    // Self-heal: re-check the deleted ids for agents in case a new agent was just assigned.
    // If any survived, immediately redeploy the variant so the agent is not stranded permanently.
    const postDeleteCounts = await getAgentCountsForVariantPolicyIds(esClient, toDelete);
    const toRedeploy = toDelete.filter((id) => (postDeleteCounts.get(id) ?? 0) > 0);
    if (toRedeploy.length > 0) {
      this.logger.warn(
        `[VersionSpecificPolicyAssignmentTask] ${
          toRedeploy.length
        } deleted variant(s) have agents after deletion (race); redeploying: ${toRedeploy.join(
          ', '
        )}`
      );
      // Group by base policy id and redeploy the affected versions.
      const byParent = new Map<string, string[]>();
      for (const policyId of toRedeploy) {
        const { baseId, version } = splitVersionSuffixFromPolicyId(policyId);
        if (version === null) continue;
        if (!byParent.has(baseId)) byParent.set(baseId, []);
        byParent.get(baseId)!.push(version);
      }
      for (const [parentId, versions] of byParent) {
        throwIfAborted(abortController);
        try {
          await agentPolicyService.deployPolicies(soClient, [parentId], undefined, {
            agentVersions: versions,
            spaceId: '*',
          });
        } catch (err) {
          this.logger.error(
            `[VersionSpecificPolicyAssignmentTask] Error redeploying variant(s) for ${parentId}: ${err}`
          );
        }
      }
    }
  }

  /**
   * Reassign every agent still on a variant policy of the given parent back to the base policy
   * (across all spaces, by agent id), then delete the now-stale variant `.fleet-policies` documents.
   */
  private async reassignOrphanedAgentsToBasePolicy(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    parentPolicyId: string,
    abortController: AbortController,
    agentOnlyVariantPolicyIds: string[] = []
  ) {
    try {
      // Include agents on a versioned `policy_id` that lack `policy_base_id` (enrolled by a downlevel
      // fleet-server after the last backfill) so they are reassigned before the variant docs are deleted.
      const variantAgentsKuery = await getVariantAgentsKuery(
        esClient,
        parentPolicyId,
        agentOnlyVariantPolicyIds
      );

      const agentIds: string[] = [];
      // Include inactive agents: reassignment is a metadata update on `.fleet-agents` that is valid
      // regardless of active status. Skipping them would delete the variant documents below while an
      // inactive agent still references one, leaving it stuck on a missing policy when it reactivates.
      const agentsFetcher = await fetchAllAgentsByKuery(esClient, soClient, {
        kuery: variantAgentsKuery,
        perPage: AGENTS_BATCHSIZE,
        showInactive: true,
      });
      for await (const agentsBatch of agentsFetcher) {
        throwIfAborted(abortController);
        for (const agent of agentsBatch) {
          agentIds.push(agent.id);
        }
      }

      if (agentIds.length > 0) {
        this.logger.info(
          `[VersionSpecificPolicyAssignmentTask] Reassigning ${agentIds.length} orphaned agents from version-specific policies of ${parentPolicyId} back to the base policy`
        );
        // Reassign by agent id (not kuery) so agents in every space are covered — the task runs
        // with a space-agnostic saved objects client.
        await reassignAgents(
          soClient,
          esClient,
          { agentIds, showInactive: true, spaceId: '*', _internalCrossSpace: true },
          parentPolicyId
        );

        // bulkUpdateAgents collects per-agent ES errors without throwing, so reassignAgents
        // returns { actionId } even if some updates silently failed (e.g. retry_on_conflict
        // exhausted under heavy check-in churn). Re-check the count before deleting variant docs:
        // if any agents remain on the variant, skip deletion so the next sweep run can retry.
        // Re-check with the same fetcher used above. Unlike `getAgentsByKuery` it adds no
        // `NOT status:unenrolled` filter on the runtime `status` field, which Elasticsearch rejects
        // when `search.allow_expensive_queries` is false. Exclude unenrolled agents with the stored
        // `active:true` field instead, so leftover unenrolled agents cannot block variant cleanup.
        let remaining = 0;
        const remainingFetcher = await fetchAllAgentsByKuery(esClient, soClient, {
          kuery: `(${variantAgentsKuery}) and active:true`,
          perPage: AGENTS_BATCHSIZE,
          showInactive: true,
        });
        for await (const remainingBatch of remainingFetcher) {
          throwIfAborted(abortController);
          remaining += remainingBatch.length;
        }
        if (remaining > 0) {
          this.logger.warn(
            `[VersionSpecificPolicyAssignmentTask] ${remaining} agent(s) still on variant policies of ${parentPolicyId} after reassignment (bulk update may have partially failed); skipping variant doc deletion so the next sweep run can retry`
          );
          return;
        }
      }

      // All agents have been moved off the variant policies (or there were none to move).
      // Safe to remove the now-stale variant documents.
      await deleteVersionSpecificFleetServerPolicies(esClient, parentPolicyId);
    } catch (error) {
      this.logger.error(
        `[VersionSpecificPolicyAssignmentTask] Error reassigning orphaned agents from version-specific policies of ${parentPolicyId}: ${error}`
      );
    }
  }
}
