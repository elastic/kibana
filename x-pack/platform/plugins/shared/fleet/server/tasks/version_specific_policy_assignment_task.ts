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
import { chunk } from 'lodash';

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
import { AgentAlreadyAssignedError } from '../errors';
import {
  splitVersionSuffixFromPolicyId,
  classifyPolicyId,
  getSentinelVersionPolicyId,
  hasSentinelVersionPolicy,
  hasSentinelVersionSuffix,
} from '../../common/services/version_specific_policies_utils';
import {
  AGENT_POLICY_INDEX,
  AGENT_POLICY_VERSION_SEPARATOR,
  AGENT_TYPE_OPAMP,
  AGENTS_INDEX,
  NOT_OPAMP_AGENT_KUERY,
} from '../../common/constants';
import { RunMetrics } from './version_specific_policy_assignment_run_metrics';
import { isSentinelPolicyVersionEnabled } from '../services/utils/sentinel_policy_version';

import { throwIfAborted } from './utils';

export const TYPE = 'fleet:version-specific-policy-assignment-task';
export const VERSION = '1.0.0';
const TITLE = 'Fleet version specific policy assignment';
const SCOPE = ['fleet'];
const DEFAULT_INTERVAL = '1m';
const TIMEOUT = '5m';
const AGENT_POLICIES_BATCHSIZE = 500;
const AGENTS_BATCHSIZE = 1000;

// OpAMP collectors have no policy to move between: they get no policy action to acknowledge, so a
// reassigned collector would stay `updating` (its `policy_revision` is cleared). The task never selects them.
const NOT_OPAMP_COLLECTOR_ES_FILTER = [{ term: { type: AGENT_TYPE_OPAMP } }];
// Agents moved per reassignment: `reassignAgents` loads the agent documents of its ids and updates them in
// one bulk request, so a group of tens of thousands of agents (e.g. inactive ones, the first time they are
// selected) is moved in batches, with a pause point between them for the abort signal.
const REASSIGN_BATCHSIZE = 1000;
const MAX_CONCURRENT_REASSIGNMENTS = 5;
// Upper bound on the number of distinct version-specific policy ids we inspect for orphaned agents
// in a single run. Far above any realistic deployment; a safety valve against unbounded aggregations.
const MAX_VERSION_SPECIFIC_POLICY_BUCKETS = 10000;
// A variant whose .fleet-policies document was written within this window is considered "fresh" and
// is never deleted, even if no agents are assigned to it right now. This atomically closes the
// race with a concurrent deployPolicies call: any racing write stamps a fresh @timestamp
// (agent_policy.ts:1946), which the deleteByQuery range filter excludes without a TOCTOU window.
const STALE_VARIANT_GRACE_MS = 60 * 60 * 1000; // 1 hour
// The orphan sweep is a safety net: policy updates already reassign agents directly. It reads up to
// MAX_VERSION_SPECIFIC_POLICY_BUCKETS policy ids and the parent policies of the variants, so it does not run
// on every run. It runs right away when the sentinel version is turned on or off, which changes what is orphaned.
const ORPHAN_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
// Distinct `policy_id`s of agents read per request of the candidate query, which pages through all of them.
const POLICY_IDS_PAGE_SIZE = 1000;
// Upper bound of the distinct agent versions read per `policy_id`: the patch versions of one minor version and
// of the few others that are mismatched. A variant with more is read with all its agents.
// The two bounds keep a page of the aggregation, `POLICY_IDS_PAGE_SIZE * (1 + MAX_AGENT_VERSIONS_PER_POLICY_ID)`
// buckets, below the default `search.max_buckets` of 65536, which would fail the search.
const MAX_AGENT_VERSIONS_PER_POLICY_ID = 10;

interface VersionSpecificPolicyAssignmentTaskState {
  lastSweepAt?: string;
  sentinelVersionEnabled?: boolean;
  // the state of a task is a `Record<string, unknown>`
  [key: string]: unknown;
}

// Agent fields read by the task: the id (always returned), the policy id and the agent version
const AGENT_SOURCE_FIELDS = ['policy_id', 'agent.version'];

// Options of the agent queries that only read the fields above: no agent status runtime field (and the
// inactivity timeouts scan it needs), no agent status in the response and only the needed source fields.
// With `showInactive: false` agents that are inactive by timeout are then not excluded, unenrolled agents are.
const LIGHT_AGENT_QUERY_OPTIONS = {
  includeStatusRuntimeField: false,
  fetchFields: [] as string[],
  _source: AGENT_SOURCE_FIELDS,
};

interface VersionSpecificPolicyAssignmentTaskConfig {
  taskInterval?: string;
  orphanSweepIntervalMs?: number;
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
  private orphanSweepIntervalMs: number;

  constructor(setupContract: VersionSpecificPolicyAssignmentTaskSetupContract) {
    const { core, taskManager, logFactory, config } = setupContract;
    this.logger = logFactory.get(this.taskId);
    this.taskInterval = config.taskInterval ?? DEFAULT_INTERVAL;
    this.orphanSweepIntervalMs = config.orphanSweepIntervalMs ?? ORPHAN_SWEEP_INTERVAL_MS;

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: TITLE,
        timeout: TIMEOUT,
        createTaskRunner: ({
          taskInstance,
          signal,
        }: {
          taskInstance: ConcreteTaskInstance;
          signal: AbortSignal;
        }) => {
          return {
            run: async () => {
              return this.runTask(taskInstance, core, signal);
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
    signal: AbortSignal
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

    // Duration and memory of the run, only measured when debug logs are on
    const runMetrics = this.logger.isLevelEnabled('debug') ? new RunMetrics() : undefined;
    const measurePhase = <T>(name: string, fn: () => Promise<T>): Promise<T> =>
      runMetrics ? runMetrics.measurePhase(name, fn) : fn();
    let runSentinelVersionEnabled: boolean | undefined;

    try {
      // Track which variant policy ids Phase 1 deployed this run so Phase 2 does not delete
      // them: Phase 1 skips agents already correctly assigned, so a wrongly-deleted variant is
      // never recreated and the agent stays stranded on a missing policy permanently.
      const deployedThisRun = new Set<string>();
      // Packages without an agent version condition in their input templates, to not load them again
      // for every agent policy of the run
      const packageHasTemplateCondition = new Map<string, boolean>();
      const sentinelVersionEnabled = await isSentinelPolicyVersionEnabled();
      runSentinelVersionEnabled = sentinelVersionEnabled;
      const previousState = (taskInstance.state ?? {}) as VersionSpecificPolicyAssignmentTaskState;
      await measurePhase('versionConditionPolicies', () =>
        this.processAgentPoliciesWithVersionConditions(
          esClient,
          soClient,
          signal,
          deployedThisRun,
          packageHasTemplateCondition
        )
      );
      if (sentinelVersionEnabled) {
        await measurePhase('sentinelAssignment', () =>
          this.assignAgentsToSentinelPolicies(esClient, soClient, signal)
        );
      }
      const shouldSweepOrphans = this.shouldSweepOrphans(previousState, sentinelVersionEnabled);
      if (shouldSweepOrphans) {
        await measurePhase('orphanSweep', () =>
          this.reassignAgentsFromOrphanedVersionSpecificPolicies(
            esClient,
            soClient,
            signal,
            deployedThisRun,
            sentinelVersionEnabled
          )
        );
      } else {
        this.logger.debug(
          '[VersionSpecificPolicyAssignmentTask] Skipping the orphan sweep, it ran recently'
        );
      }
      this.endRun('success');
      const state: VersionSpecificPolicyAssignmentTaskState = {
        lastSweepAt: shouldSweepOrphans ? new Date().toISOString() : previousState.lastSweepAt,
        sentinelVersionEnabled,
      };
      return { state };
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
    } finally {
      if (runMetrics) {
        this.logger.debug(
          `[VersionSpecificPolicyAssignmentTask] Run metrics: ${JSON.stringify({
            sentinelVersionEnabled: runSentinelVersionEnabled,
            ...runMetrics.stop(),
          })}`
        );
      }
    }
  };

  private shouldSweepOrphans(
    state: VersionSpecificPolicyAssignmentTaskState,
    sentinelVersionEnabled: boolean
  ): boolean {
    if (!state.lastSweepAt || state.sentinelVersionEnabled !== sentinelVersionEnabled) {
      return true;
    }
    const elapsedMs = Date.now() - Date.parse(state.lastSweepAt);
    return Number.isNaN(elapsedMs) || elapsedMs >= this.orphanSweepIntervalMs;
  }

  /**
   * Moves the agents to the policy in batches of `REASSIGN_BATCHSIZE`. The agents that were not moved when the run
   * is aborted or fails stay selected, and are moved by the next run.
   */
  private async reassignAgentsInBatches(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    agentIds: string[],
    targetPolicyId: string,
    options: { showInactive: boolean },
    signal: AbortSignal
  ) {
    for (const agentIdsBatch of chunk(agentIds, REASSIGN_BATCHSIZE)) {
      throwIfAborted(signal);
      await reassignAgents(
        soClient,
        esClient,
        {
          agentIds: agentIdsBatch,
          showInactive: options.showInactive,
          spaceId: '*',
          _internalCrossSpace: true,
        },
        targetPolicyId
      );
    }
  }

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
    signal: AbortSignal,
    deployedThisRun: Set<string>,
    packageHasTemplateCondition: Map<string, boolean>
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
      // a count query for every policy of every run.
      const candidatesByPolicyId = await this.findPolicyIdsWithCandidateAgents(
        esClient,
        agentPolicyPageResults.map((agentPolicy) => agentPolicy.id),
        signal
      );
      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] ${candidatesByPolicyId.size} of ${agentPolicyPageResults.length} agent policies have agents to assign`
      );

      for (const agentPolicy of agentPolicyPageResults) {
        if (!candidatesByPolicyId.has(agentPolicy.id)) {
          continue;
        }
        throwIfAborted(signal);
        await this.processAgentPolicyForVersionAssignment(
          esClient,
          soClient,
          agentPolicy,
          signal,
          deployedThisRun,
          packageHasTemplateCondition,
          candidatesByPolicyId.get(agentPolicy.id)!
        );
      }
    }
  }

  /**
   * Moves agents on a plain policy id to the `<id>#sentinel` copy, for policies without version
   * conditions (those are handled by `processAgentPoliciesWithVersionConditions`). The plain
   * `.fleet-policies` document is kept, since newly enrolled agents start on it.
   *
   * Managed and agentless policies are left on the plain id.
   */
  private async assignAgentsToSentinelPolicies(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    signal: AbortSignal
  ) {
    const agentPolicyFetcher = await agentPolicyService.fetchAllAgentPolicies(soClient, {
      kuery: [
        `not ${AGENT_POLICY_SAVED_OBJECT_TYPE}.has_agent_version_conditions:true`,
        // Keep in sync with `hasSentinelVersionPolicy`.
        `not ${AGENT_POLICY_SAVED_OBJECT_TYPE}.is_managed:true`,
        `not ${AGENT_POLICY_SAVED_OBJECT_TYPE}.supports_agentless:true`,
      ].join(' and '),
      perPage: AGENT_POLICIES_BATCHSIZE,
      fields: ['id', 'revision'],
      spaceId: '*',
    });

    for await (const agentPolicyPageResults of agentPolicyFetcher) {
      throwIfAborted(signal);
      if (!agentPolicyPageResults.length) {
        return;
      }
      const revisionByPolicyId = new Map(agentPolicyPageResults.map((p) => [p.id, p.revision]));

      const agentIdsByPolicyId = new Map<string, string[]>();
      const agentsFetcher = await fetchAllAgentsByKuery(esClient, soClient, {
        kuery: `policy_id:(${agentPolicyPageResults
          .map((p) => `"${escapeQuotes(p.id)}"`)
          .join(' or ')}) and ${NOT_OPAMP_AGENT_KUERY}`,
        perPage: AGENTS_BATCHSIZE,
        showInactive: false,
        ...LIGHT_AGENT_QUERY_OPTIONS,
      });
      for await (const agentsBatch of agentsFetcher) {
        throwIfAborted(signal);
        for (const agent of agentsBatch) {
          if (!agent.policy_id) continue;
          const agentIds = agentIdsByPolicyId.get(agent.policy_id);
          if (agentIds) {
            agentIds.push(agent.id);
          } else {
            agentIdsByPolicyId.set(agent.policy_id, [agent.id]);
          }
        }
      }
      if (agentIdsByPolicyId.size === 0) {
        continue;
      }

      const policyIdsToAssign = await this.ensureSentinelPoliciesUpToDate(
        esClient,
        soClient,
        new Map(
          [...agentIdsByPolicyId.keys()].map((policyId) => [
            policyId,
            revisionByPolicyId.get(policyId) ?? 0,
          ])
        )
      );

      await pMap(
        policyIdsToAssign,
        async (policyId) => {
          throwIfAborted(signal);
          const agentIds = agentIdsByPolicyId.get(policyId)!;
          const targetPolicyId = getSentinelVersionPolicyId(policyId);
          this.logger.debug(
            `[VersionSpecificPolicyAssignmentTask] Reassigning ${agentIds.length} agents to ${targetPolicyId}`
          );
          try {
            await this.reassignAgentsInBatches(
              esClient,
              soClient,
              agentIds,
              targetPolicyId,
              { showInactive: false },
              signal
            );
          } catch (error) {
            this.logReassignError(targetPolicyId, error);
          }
        },
        { concurrency: MAX_CONCURRENT_REASSIGNMENTS }
      );
    }
  }

  /**
   * The single place that guarantees `#sentinel` documents exist: every flow that assigns agents to
   * `#sentinel` must call this first and only target the returned policy ids.
   *
   * Deploys the policies whose `#sentinel` document is missing or behind the policy revision (e.g. the
   * policy was not updated since the sentinel version was enabled), so agents are never moved to a
   * `#sentinel` policy that does not exist yet. Returns the policy ids whose `#sentinel` document is
   * up to date, which are safe to assign agents to.
   */
  private async ensureSentinelPoliciesUpToDate(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    revisionByPolicyId: Map<string, number>
  ): Promise<string[]> {
    const policyIds = [...revisionByPolicyId.keys()];
    if (policyIds.length === 0) {
      return [];
    }
    const getUpToDatePolicyIds = async () => {
      const response = await esClient.search<
        unknown,
        { policies: { buckets: Array<{ key: string; max_revision: { value: number | null } }> } }
      >({
        index: AGENT_POLICY_INDEX,
        ignore_unavailable: true,
        size: 0,
        query: { terms: { policy_id: policyIds.map(getSentinelVersionPolicyId) } },
        aggs: {
          policies: {
            terms: { field: 'policy_id', size: policyIds.length },
            aggs: { max_revision: { max: { field: 'revision_idx' } } },
          },
        },
      });
      const upToDate = new Set<string>();
      for (const bucket of response.aggregations?.policies?.buckets ?? []) {
        const { baseId } = splitVersionSuffixFromPolicyId(bucket.key);
        if ((bucket.max_revision.value ?? 0) >= (revisionByPolicyId.get(baseId) ?? 0)) {
          upToDate.add(baseId);
        }
      }
      return upToDate;
    };

    const upToDate = await getUpToDatePolicyIds();
    const toDeploy = policyIds.filter((id) => !upToDate.has(id));
    if (toDeploy.length === 0) {
      return policyIds;
    }

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Deploying sentinel policy for ${toDeploy.length} agent policies`
    );
    try {
      await agentPolicyService.deployPolicies(soClient, toDeploy, undefined, { spaceId: '*' });
    } catch (error) {
      this.logger.error(
        `[VersionSpecificPolicyAssignmentTask] Error deploying sentinel policies: ${error}`
      );
    }
    const upToDateAfterDeploy = await getUpToDatePolicyIds();
    return policyIds.filter((id) => upToDateAfterDeploy.has(id));
  }

  /**
   * Process a single agent policy to find and reassign agents to version-specific policies
   */
  private async processAgentPolicyForVersionAssignment(
    esClient: ElasticsearchClient,
    soClient: SavedObjectsClientContract,
    agentPolicy: AgentPolicy,
    signal: AbortSignal,
    deployedThisRun: Set<string>,
    packageHasTemplateCondition: Map<string, boolean>,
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
      signal,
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
      signal,
      deployedThisRun,
      packageHasTemplateCondition
    );
  }

  /**
   * Which of the given agent policies have agents that `findAgentsNeedingVersionSpecificPolicies` may
   * find, with one search for all of them. Same agents as its query, so that it can skip the others:
   * - active agents on the policy or on its `#sentinel` copy
   * - active agents on a variant that run another minor version than the one of the variant, whenever they
   *   upgraded. They are found with the agent versions per `policy_id`, not by reading the agents, so that
   *   an idle fleet, where every agent is on the matching variant, is not read on every run.
   *
   * The result has the variants with such agents of every agent policy, to look only at those agents.
   * Agents without `policy_base_id` (enrolled by an older fleet-server) are found through their `policy_id`,
   * so that a missing field never hides an agent. Those can be of any agent policy, so the `policy_id`s are
   * paged through rather than truncated.
   */
  private async findPolicyIdsWithCandidateAgents(
    esClient: ElasticsearchClient,
    agentPolicyIds: string[],
    signal: AbortSignal
  ): Promise<Map<string, MismatchedVariant[]>> {
    // An agent policy has candidates when it has agents on the policy or `#sentinel`, or on a mismatched variant
    const candidates = new Map<string, MismatchedVariant[]>();
    const policyIds = new Set(agentPolicyIds);
    if (policyIds.size === 0) {
      return candidates;
    }
    const sentinelPolicyIds = agentPolicyIds.map(getSentinelVersionPolicyId);
    const parentPolicyIds = [...agentPolicyIds, ...sentinelPolicyIds];
    const getVariants = (baseId: string) => {
      const variants = candidates.get(baseId) ?? [];
      candidates.set(baseId, variants);
      return variants;
    };

    let afterKey: Record<string, string> | undefined;
    do {
      throwIfAborted(signal);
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
            must_not: NOT_OPAMP_COLLECTOR_ES_FILTER,
            should: [
              // on the policy or on its `#sentinel` copy
              { terms: { policy_id: parentPolicyIds } },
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
        const { kind, baseId, version } = classifyPolicyId(policyId);
        if (!policyIds.has(baseId)) {
          continue;
        }
        if (kind !== 'agentVersion') {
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
    signal: AbortSignal,
    mismatchedVariants: MismatchedVariant[]
  ): Promise<AgentVersionGroup[]> {
    const agentsByMinorVersion = new Map<string, string[]>();

    // Build the kuery to find agents needing reassignment:
    // 1. Agents on the parent policy (not a versioned policy)
    // 2. Agents on a versioned policy derived from this parent that run another minor version than the one
    //    of their variant, whenever they upgraded

    // Query 1: Agents on parent policy (newly enrolled or need initial assignment), or on its
    // `#sentinel` copy (the policy had no version conditions before and agents were moved to `#sentinel`)
    const parentPolicyKuery = `policy_id:("${escapeQuotes(agentPolicyId)}" or "${escapeQuotes(
      getSentinelVersionPolicyId(agentPolicyId)
    )}")`;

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

    const combinedKuery = `((${parentPolicyKuery})${
      versionedPolicyKuery ? ` OR (${versionedPolicyKuery})` : ''
    }) AND ${NOT_OPAMP_AGENT_KUERY}`;

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Searching for agents with kuery: ${combinedKuery}`
    );

    // First, check if there are any agents matching our criteria. Agents that are inactive by timeout are
    // included: the stored `active` field is used instead of the status, and moving them is a metadata update.
    const { total } = await getAgentsByKuery(esClient, soClient, {
      kuery: combinedKuery,
      showInactive: false,
      perPage: 0,
      includeStatusRuntimeField: false,
    });

    if (total === 0) {
      return [];
    }

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Found ${total} agents that may need version-specific policy assignment`
    );

    // Fetch agents and group by minor version
    const groupAgentsByMinorVersion = async (
      agentsFetcher: Awaited<ReturnType<typeof fetchAllAgentsByKuery>>
    ) => {
      for await (const agentsBatch of agentsFetcher) {
        throwIfAborted(signal);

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
    };

    await groupAgentsByMinorVersion(
      await fetchAllAgentsByKuery(esClient, soClient, {
        kuery: combinedKuery,
        perPage: AGENTS_BATCHSIZE,
        showInactive: false,
        ...LIGHT_AGENT_QUERY_OPTIONS,
      })
    );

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
    signal: AbortSignal,
    deployedThisRun: Set<string>,
    packageHasTemplateCondition: Map<string, boolean>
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

        const packageKey = `${packagePolicy.package.name}@${packagePolicy.package.version}`;
        // Nothing to compile for a package without an agent version condition in its input templates
        if (packageHasTemplateCondition.get(packageKey) === false) {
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

        const hasTemplateCondition = hasAgentVersionConditionInInputTemplate(assetsMap);
        packageHasTemplateCondition.set(packageKey, hasTemplateCondition);
        if (hasTemplateCondition) {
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
          throwIfAborted(signal);
          await this.reassignAgentsToVersionedPolicy(esClient, soClient, versionGroup, signal);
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
    signal: AbortSignal
  ) {
    const { minorVersion, agentPolicyId, agentIds } = versionGroup;
    const targetPolicyId = `${agentPolicyId}${AGENT_POLICY_VERSION_SEPARATOR}${minorVersion}`;

    this.logger.debug(
      `[VersionSpecificPolicyAssignmentTask] Reassigning ${agentIds.length} agents to versioned policy ${targetPolicyId}`
    );

    try {
      await this.reassignAgentsInBatches(
        esClient,
        soClient,
        agentIds,
        targetPolicyId,
        // the agents were selected above, agents that are inactive by timeout included
        { showInactive: true },
        signal
      );

      this.logger.debug(
        `[VersionSpecificPolicyAssignmentTask] Successfully reassigned agents to ${targetPolicyId}`
      );
    } catch (error) {
      this.logReassignError(targetPolicyId, error);
    }
  }

  /**
   * `AgentAlreadyAssignedError` means that the agents were already moved to the target policy since they
   * were selected. That is expected, so it is not logged as an error. Other reassignment errors, e.g. hosted
   * agents, are still logged as errors.
   */
  private logReassignError(targetPolicyId: string, error: unknown) {
    const message = `[VersionSpecificPolicyAssignmentTask] Error reassigning agents to ${targetPolicyId}: ${error}`;
    if (error instanceof AgentAlreadyAssignedError) {
      this.logger.debug(message);
    } else {
      this.logger.error(message);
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
    signal: AbortSignal,
    deployedThisRun: Set<string>,
    sentinelVersionEnabled: boolean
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
      signal
    );
    if (sentinelVersionEnabled) {
      // `#sentinel` is not a variant to clean up while the sentinel version is enabled.
      for (const [baseId, ids] of agentOnlyVariantIdsByParent) {
        const nonSentinelIds = ids.filter((id) => !hasSentinelVersionSuffix(id));
        if (nonSentinelIds.length === 0) {
          agentOnlyVariantIdsByParent.delete(baseId);
        } else {
          agentOnlyVariantIdsByParent.set(baseId, nonSentinelIds);
        }
      }
    }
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
      const { kind, baseId, version } = classifyPolicyId(bucket.key);
      if (kind === 'base') continue;
      if (kind === 'sentinel' && sentinelVersionEnabled) continue;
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
      {
        fields: [
          'id',
          'revision',
          'is_managed',
          'supports_agentless',
          'has_agent_version_conditions',
        ],
        ignoreMissing: true,
      }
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
        throwIfAborted(signal);
        await this.reassignOrphanedAgentsToBasePolicy(
          esClient,
          soClient,
          parentPolicyId,
          signal,
          agentOnlyVariantIdsByParent.get(parentPolicyId),
          sentinelVersionEnabled,
          parentPoliciesById.get(parentPolicyId)
        );
      }
    }

    // Case 2: parent still has version conditions but individual variants may be stale.
    if (withConditionParentIds.size > 0) {
      throwIfAborted(signal);
      await this.deleteStaleVariantsForActiveParents(
        esClient,
        soClient,
        variantBuckets.filter((b) => withConditionParentIds.has(b.baseId)),
        deployedThisRun,
        signal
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
    signal: AbortSignal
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

    throwIfAborted(signal);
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
        const { kind, baseId, version } = classifyPolicyId(policyId);
        if (kind !== 'agentVersion') continue;
        if (!byParent.has(baseId)) byParent.set(baseId, []);
        byParent.get(baseId)!.push(version);
      }
      for (const [parentId, versions] of byParent) {
        throwIfAborted(signal);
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
    signal: AbortSignal,
    agentOnlyVariantPolicyIds: string[] = [],
    sentinelVersionEnabled: boolean = false,
    parentPolicy?: Pick<AgentPolicy, 'revision' | 'is_managed' | 'supports_agentless'>
  ) {
    // With the sentinel version enabled, `#sentinel` agents and documents are kept, and agents on
    // other variants go straight to `#sentinel` instead of the base policy.
    const sentinelPolicyId = getSentinelVersionPolicyId(parentPolicyId);
    try {
      // Include agents on a versioned `policy_id` that lack `policy_base_id` (enrolled by a downlevel
      // fleet-server after the last backfill) so they are reassigned before the variant docs are deleted.
      const allVariantAgentsKuery = await getVariantAgentsKuery(
        esClient,
        parentPolicyId,
        agentOnlyVariantPolicyIds
      );
      // OpAMP collectors are left alone, like in the assignment: they have no policy to move between
      const variantAgentsKuery = `(${
        sentinelVersionEnabled
          ? `(${allVariantAgentsKuery}) and not policy_id:"${escapeQuotes(sentinelPolicyId)}"`
          : allVariantAgentsKuery
      }) and ${NOT_OPAMP_AGENT_KUERY}`;

      const agentIds: string[] = [];
      // Include inactive agents: reassignment is a metadata update on `.fleet-agents` that is valid
      // regardless of active status. Skipping them would delete the variant documents below while an
      // inactive agent still references one, leaving it stuck on a missing policy when it reactivates.
      const agentsFetcher = await fetchAllAgentsByKuery(esClient, soClient, {
        kuery: variantAgentsKuery,
        perPage: AGENTS_BATCHSIZE,
        showInactive: true,
        ...LIGHT_AGENT_QUERY_OPTIONS,
      });
      for await (const agentsBatch of agentsFetcher) {
        throwIfAborted(signal);
        for (const agent of agentsBatch) {
          agentIds.push(agent.id);
        }
      }

      if (agentIds.length > 0) {
        // Only target `#sentinel` once its document is known to exist, otherwise the agents would
        // be left on a missing policy. Falling back to the base policy is always safe: the
        // sentinel assignment moves the agents later.
        let targetPolicyId = parentPolicyId;
        if (sentinelVersionEnabled && (!parentPolicy || hasSentinelVersionPolicy(parentPolicy))) {
          const upToDatePolicyIds = await this.ensureSentinelPoliciesUpToDate(
            esClient,
            soClient,
            new Map([[parentPolicyId, parentPolicy?.revision ?? 0]])
          );
          if (upToDatePolicyIds.includes(parentPolicyId)) {
            targetPolicyId = sentinelPolicyId;
          }
        }
        this.logger.info(
          `[VersionSpecificPolicyAssignmentTask] Reassigning ${agentIds.length} orphaned agents from version-specific policies of ${parentPolicyId} back to ${targetPolicyId}`
        );
        // Reassign by agent id (not kuery) so agents in every space are covered — the task runs
        // with a space-agnostic saved objects client.
        await this.reassignAgentsInBatches(
          esClient,
          soClient,
          agentIds,
          targetPolicyId,
          { showInactive: true },
          signal
        );

        // bulkUpdateAgents collects per-agent ES errors without throwing, so reassignAgents
        // returns { actionId } even if some updates silently failed (e.g. retry_on_conflict
        // exhausted under heavy check-in churn). Re-check the count before deleting variant docs:
        // if any agents remain on the variant, skip deletion so the next sweep run can retry.
        const { total: remaining } = await getAgentsByKuery(esClient, soClient, {
          kuery: variantAgentsKuery,
          showInactive: true,
          perPage: 0,
          // The default `NOT status:unenrolled` filter queries a runtime field, which Elasticsearch
          // rejects when `search.allow_expensive_queries` is false. The stored `active:true` filter
          // used instead excludes unenrolled agents just the same.
          includeStatusRuntimeField: false,
        });
        if (remaining > 0) {
          this.logger.warn(
            `[VersionSpecificPolicyAssignmentTask] ${remaining} agent(s) still on variant policies of ${parentPolicyId} after reassignment (bulk update may have partially failed); skipping variant doc deletion so the next sweep run can retry`
          );
          return;
        }
      }

      // All agents have been moved off the variant policies (or there were none to move).
      // Safe to remove the now-stale variant documents.
      await deleteVersionSpecificFleetServerPolicies(esClient, parentPolicyId, {
        keepPolicyIds: sentinelVersionEnabled ? [sentinelPolicyId] : [],
      });
    } catch (error) {
      this.logger.error(
        `[VersionSpecificPolicyAssignmentTask] Error reassigning orphaned agents from version-specific policies of ${parentPolicyId}: ${error}`
      );
    }
  }
}
