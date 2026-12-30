/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coerce, satisfies } from 'semver';

import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';

import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';

import { appContextService } from '../app_context';
import { collectCompiledSecretRefIds } from '../secrets';
import * as AgentService from '../agents';
import type { FleetServerPolicy, FullAgentPolicy, FullAgentPolicyInput } from '../../types';
import type { SecretReference } from '../../../common/types';
import { agentPolicyService } from '../agent_policy';
import type { PackageInfo, PackagePolicyAssetsMap } from '../../../common/types';
import {
  AGENT_POLICY_INDEX,
  AGENT_POLICY_VERSION_SEPARATOR,
  AGENTS_INDEX,
} from '../../../common/constants';
import { getPatchVariantVersionsForMinors } from '../../../common/services/otel_component_versions';
import {
  splitVersionSuffixFromPolicyId,
  hasAgentVersionSuffix,
  classifyPolicyId,
} from '../../../common/services/version_specific_policies_utils';

/** Field on `.fleet-agents` / `.fleet-policies` holding the canonical (suffix-stripped) policy id. */
const POLICY_BASE_ID_FIELD = 'policy_base_id';

/**
 * KQL matching agents assigned to a version-specific variant of the given base policy — but NOT the
 * base policy itself. Term-based on `policy_base_id` (no wildcard/prefix), so it stays compatible
 * with `search.allow_expensive_queries: false`.
 *
 * Mixed-version rollout note: an agent enrolled by a downlevel fleet-server after the last Kibana
 * setup backfill will have a versioned `policy_id` (e.g. `policy1#9.4`) but no `policy_base_id`
 * field. To still match such agents, pass the known `variantPolicyIds` (full ids, e.g.
 * `policy1#9.4`): agents with one of those exact `policy_id`s and no `policy_base_id` are matched
 * too. Exact terms only, so this stays compatible with `search.allow_expensive_queries: false`.
 */
export function buildVariantAgentsKuery(
  parentPolicyId: string,
  variantPolicyIds: string[] = []
): string {
  const escapedId = escapeQuotes(parentPolicyId);
  const baseClause = `${POLICY_BASE_ID_FIELD}:"${escapedId}" and not policy_id:"${escapedId}"`;
  if (variantPolicyIds.length === 0) {
    return baseClause;
  }
  const idList = variantPolicyIds.map((id) => `"${escapeQuotes(id)}"`).join(' or ');
  return `(${baseClause}) or (policy_id:(${idList}) and not ${POLICY_BASE_ID_FIELD}:*)`;
}

const MAX_VARIANT_POLICY_IDS_PER_PARENT = 1000;
const POLICY_ID_DISCOVERY_PAGE_SIZE = 1000;

/**
 * Lists the full variant policy ids (e.g. `"<parentId>#9.4"`) present in `.fleet-policies` for a
 * parent. Used to match agents that have a versioned `policy_id` but no `policy_base_id` yet.
 */
export async function getVariantPolicyIdsForParent(
  esClient: ElasticsearchClient,
  parentPolicyId: string
): Promise<string[]> {
  const response = await esClient.search<
    unknown,
    { variant_policy_ids: { buckets: Array<{ key: string }> } }
  >({
    index: AGENT_POLICY_INDEX,
    ignore_unavailable: true,
    size: 0,
    query: {
      bool: {
        filter: [{ term: { [POLICY_BASE_ID_FIELD]: parentPolicyId } }],
        must_not: [{ term: { policy_id: parentPolicyId } }],
      },
    },
    aggs: {
      variant_policy_ids: {
        terms: { field: 'policy_id', size: MAX_VARIANT_POLICY_IDS_PER_PARENT },
      },
    },
  });
  return (response.aggregations?.variant_policy_ids?.buckets ?? []).map((b) => b.key);
}

/**
 * Same as {@link getVariantPolicyIdsForParent} for several parents, with a single query: the full
 * variant policy ids (e.g. `"<parentId>#9.4"`) present in `.fleet-policies`, by parent.
 */
export async function getVariantPolicyIdsForParents(
  esClient: ElasticsearchClient,
  parentPolicyIds: string[]
): Promise<Map<string, string[]>> {
  const byParent = new Map<string, string[]>();
  if (parentPolicyIds.length === 0) {
    return byParent;
  }
  const response = await esClient.search<
    unknown,
    { variant_policy_ids: { buckets: Array<{ key: string }> } }
  >({
    index: AGENT_POLICY_INDEX,
    ignore_unavailable: true,
    size: 0,
    query: {
      bool: {
        filter: [{ terms: { [POLICY_BASE_ID_FIELD]: parentPolicyIds } }],
        must_not: [{ terms: { policy_id: parentPolicyIds } }],
      },
    },
    aggs: {
      variant_policy_ids: {
        terms: {
          field: 'policy_id',
          size: parentPolicyIds.length * MAX_VARIANT_POLICY_IDS_PER_PARENT,
        },
      },
    },
  });
  for (const { key: policyId } of response.aggregations?.variant_policy_ids?.buckets ?? []) {
    const { baseId, version } = splitVersionSuffixFromPolicyId(policyId);
    if (version === null) continue;
    byParent.set(baseId, [...(byParent.get(baseId) ?? []), policyId]);
  }
  return byParent;
}

/**
 * Same as {@link buildVariantAgentsKuery}, with the variant ids looked up from `.fleet-policies`
 * and merged with `extraVariantPolicyIds` (e.g. ids only known from agents whose variant document
 * is already gone).
 */
export async function getVariantAgentsKuery(
  esClient: ElasticsearchClient,
  parentPolicyId: string,
  extraVariantPolicyIds: string[] = []
): Promise<string> {
  const policyIds = await getVariantPolicyIdsForParent(esClient, parentPolicyId);
  return buildVariantAgentsKuery(
    parentPolicyId,
    Array.from(new Set([...policyIds, ...extraVariantPolicyIds]))
  );
}

/**
 * Returns the versioned policy ids (e.g. `"<parentId>#9.4"`) referenced by agents that have no
 * `policy_base_id`, grouped by parent (base) policy id. These agents were enrolled by a downlevel
 * fleet-server after the last setup backfill and cannot be located via `policy_base_id`; the
 * variant `.fleet-policies` document they reference may also already be gone.
 */
export async function getVariantPolicyIdsFromAgentsWithoutBaseId(
  esClient: ElasticsearchClient,
  signal?: AbortSignal
): Promise<Map<string, string[]>> {
  const byParent = new Map<string, string[]>();
  let afterKey: Record<string, string> | undefined;

  // Page through every distinct `policy_id` of agents lacking `policy_base_id` with a composite
  // aggregation, so discovery is not capped to the top-N buckets. Versioned ids are picked out
  // client-side (no `include` regex / wildcard query), keeping this compatible with
  // `search.allow_expensive_queries: false`. After the setup backfill the set is tiny.
  do {
    signal?.throwIfAborted();
    const response: SearchResponse<
      unknown,
      {
        policy_ids: {
          buckets: Array<{ key: { policy_id: string } }>;
          after_key?: Record<string, string>;
        };
      }
    > = await esClient.search(
      {
        index: AGENTS_INDEX,
        ignore_unavailable: true,
        size: 0,
        // Unenrolled agents are excluded from reassignment, so they are not worth discovering.
        query: {
          bool: {
            must_not: [
              { exists: { field: POLICY_BASE_ID_FIELD } },
              { exists: { field: 'unenrolled_at' } },
            ],
          },
        },
        aggs: {
          policy_ids: {
            composite: {
              size: POLICY_ID_DISCOVERY_PAGE_SIZE,
              sources: [{ policy_id: { terms: { field: 'policy_id' } } }],
              ...(afterKey ? { after: afterKey } : {}),
            },
          },
        },
      },
      { signal }
    );

    const agg = response.aggregations?.policy_ids;
    for (const { key } of agg?.buckets ?? []) {
      const policyId = key.policy_id;
      const { baseId, version } = splitVersionSuffixFromPolicyId(policyId);
      if (version === null) continue;
      byParent.set(baseId, [...(byParent.get(baseId) ?? []), policyId]);
    }
    afterKey = (agg?.buckets.length ?? 0) > 0 ? agg?.after_key : undefined;
  } while (afterKey);

  return byParent;
}

export async function getAgentVersionsForVersionSpecificPolicies(): Promise<string[]> {
  const commonVersions = [];
  const kibanaVersion = appContextService.getKibanaVersion();
  const coercedKibanaVersion = coerce(kibanaVersion);
  if (coercedKibanaVersion) {
    // current major.minor
    commonVersions.push(`${coercedKibanaVersion.major}.${coercedKibanaVersion.minor}`);
    // previous minor
    if (coercedKibanaVersion.minor > 0) {
      commonVersions.push(`${coercedKibanaVersion.major}.${coercedKibanaVersion.minor - 1}`);
    }
    const availableVersions = await AgentService.getAvailableVersions();
    const previousMajorLatestMinor = availableVersions
      .sort((a, b) => b.localeCompare(a))
      .find((version) => version.startsWith(`${coercedKibanaVersion.major - 1}.`));
    // previous major's latest minor
    if (previousMajorLatestMinor) {
      const coercedPreviousMajorLatestMinor = coerce(previousMajorLatestMinor);
      if (coercedPreviousMajorLatestMinor) {
        commonVersions.push(
          `${coercedPreviousMajorLatestMinor.major}.${coercedPreviousMajorLatestMinor.minor}`
        );
      }
    }
  }
  // Patch versions of those minors that get their own variant, e.g. `9.4.6` next to `9.4`
  commonVersions.push(...getPatchVariantVersionsForMinors(commonVersions));
  appContextService
    .getLogger()
    .debug(`Common agent versions for version specific policies: ${commonVersions.join(', ')}`);
  return commonVersions;
}

// Root keys of the full agent policy that hold the OpenTelemetry collector config
const OTEL_COLLECTOR_ROOT_KEYS = [
  'extensions',
  'receivers',
  'processors',
  'connectors',
  'exporters',
  'service',
] as const;

const hasOtelCollectorConfig = (fullPolicy: FullAgentPolicy): boolean =>
  OTEL_COLLECTOR_ROOT_KEYS.some((key) => fullPolicy[key] !== undefined);

/**
 * The OpenTelemetry collector config of a variant, rendered for its agent version. Keys of the base
 * policy that the variant does not render are removed rather than inherited.
 */
const withVariantOtelCollectorConfig = (
  baseData: FleetServerPolicy['data'],
  variantPolicy: FullAgentPolicy | null
): FleetServerPolicy['data'] => {
  if (!variantPolicy) {
    return baseData;
  }
  const data: FleetServerPolicy['data'] = { ...baseData };
  for (const key of OTEL_COLLECTOR_ROOT_KEYS) {
    if (variantPolicy[key] !== undefined) {
      data[key] = variantPolicy[key];
    } else {
      delete data[key];
    }
  }
  return data;
};

function getInputsForVersion(inputs: FullAgentPolicyInput[], ver: string) {
  return inputs.filter((input) => {
    return (
      !input.meta?.package?.agentVersion || satisfies(coerce(ver)!, input.meta.package.agentVersion)
    );
  });
}

export async function getVersionSpecificPolicies(
  soClient: SavedObjectsClientContract,
  fleetServerPolicy: FleetServerPolicy,
  fullPolicy: FullAgentPolicy,
  agentVersions?: string[],
  options?: { spaceId?: string }
): Promise<FleetServerPolicy[]> {
  const fleetServerPolicies: FleetServerPolicy[] = [];

  for (const version of agentVersions ?? (await getAgentVersionsForVersionSpecificPolicies())) {
    let updatedFullPolicy: FullAgentPolicy | null = null;

    // if some of the inputs have template level conditions, we have to recreate the full agent policy with agent version.
    // The OpenTelemetry collector config is rendered at the root of the policy, not in `inputs`, and
    // depends on the agent version too.
    if (
      fullPolicy.inputs.some((input) => !input.meta?.package?.agentVersion) ||
      hasOtelCollectorConfig(fullPolicy)
    ) {
      // read compiled template for agent version from package policy SO
      updatedFullPolicy = await agentPolicyService.getFullAgentPolicy(soClient, fullPolicy.id, {
        agentVersion: version,
        spaceId: options?.spaceId,
      });
    }
    const versionedPolicyId = `${fullPolicy.id}${AGENT_POLICY_VERSION_SEPARATOR}${version}`;
    const versionSpecificPolicy: FleetServerPolicy = {
      ...fleetServerPolicy,
      policy_id: versionedPolicyId,
      policy_base_id: fullPolicy.id,
      data: {
        ...withVariantOtelCollectorConfig(fleetServerPolicy.data, updatedFullPolicy),
        // The agent reports the policy id from `data.id` on checkin, so it must carry the
        // version suffix too. Otherwise the agent reports the base id, fleet-server sees a
        // mismatch against the versioned `agent.policy_id`, and the agent churns on
        // POLICY_CHANGE actions every checkin. See https://github.com/elastic/kibana/issues/276294
        id: versionedPolicyId,
        inputs: getInputsForVersion(updatedFullPolicy?.inputs ?? fullPolicy.inputs, version),
        // Remove refs for inputs that getInputsForVersion strips from this variant. Only scan the
        // stripped inputs: output/fleet-server-host/download-source secrets live outside `inputs`
        // (in data.outputs, data.fleet, etc.) and have no $co.elastic.secret{X} placeholder there,
        // so scanning all refs against versionedInputs would incorrectly drop them.
        secret_references: (() => {
          const sourceInputs = updatedFullPolicy?.inputs ?? fullPolicy.inputs;
          const versionedInputs = getInputsForVersion(sourceInputs, version);
          const strippedInputs = sourceInputs.filter((inp) => !versionedInputs.includes(inp));
          const strippedIds = collectCompiledSecretRefIds(strippedInputs);
          // A secret placeholder can appear in both a stripped input and a retained input (e.g. one
          // var compiles into two inputs with different agentVersion gates). Only remove an id when
          // it appears in stripped inputs AND is absent from the retained inputs.
          const versionedIds = collectCompiledSecretRefIds(versionedInputs);
          const refs: SecretReference[] =
            updatedFullPolicy?.secret_references ??
            (fleetServerPolicy.data?.secret_references as SecretReference[] | undefined) ??
            [];
          return strippedIds
            ? refs.filter(({ id: refId }) => !strippedIds.has(refId) || !!versionedIds?.has(refId))
            : refs;
        })(),
      },
    };
    fleetServerPolicies.push(versionSpecificPolicy);
  }

  return fleetServerPolicies;
}

/**
 * Reassign any agents still on a version-specific variant policy (`<parentId>#<version>`) of a
 * parent that no longer requires them back to the base policy, so they keep syncing.
 *
 * Without this, removing the integration/input that required version-specific policies leaves
 * agents assigned to a variant policy that is never updated again, so they get stuck reporting an
 * outdated policy. See https://github.com/elastic/kibana/issues/276294
 *
 * This is the inline fast path invoked from the agent policy update, and is scoped to the caller's
 * space via `soClient`. It intentionally does NOT delete the variant `.fleet-policies` documents:
 * deletion is global (across spaces) and owned by the periodic sweep, which first reassigns agents
 * across every space. Deleting here would strand agents in other spaces that still reference the
 * variant document until the next sweep run.
 */
export async function reassignAgentsFromVersionSpecificPolicies(
  soClient: SavedObjectsClientContract,
  esClient: ElasticsearchClient,
  parentPolicyId: string
): Promise<void> {
  const logger = appContextService.getLogger();
  const variantKuery = await getVariantAgentsKuery(esClient, parentPolicyId);

  const { total } = await AgentService.getAgentsByKuery(esClient, soClient, {
    kuery: variantKuery,
    showInactive: false,
    perPage: 0,
  });
  if (total === 0) {
    return;
  }
  logger.info(
    `Reassigning ${total} agents from version-specific policies of ${parentPolicyId} back to the base policy`
  );
  await AgentService.reassignAgents(
    soClient,
    esClient,
    { kuery: variantKuery, showInactive: false },
    parentPolicyId
  );
}

/**
 * Delete the version-specific (`<parentId>#<version>`) documents for a parent agent policy from
 * the `.fleet-policies` index. Used when a policy no longer requires version-specific policies so
 * the now-stale variant documents don't linger.
 */
export async function deleteVersionSpecificFleetServerPolicies(
  esClient: ElasticsearchClient,
  parentPolicyId: string,
  { keepPolicyIds = [] }: { keepPolicyIds?: string[] } = {}
): Promise<void> {
  await esClient.deleteByQuery({
    index: AGENT_POLICY_INDEX,
    ignore_unavailable: true,
    // Match only the variant documents: `policy_base_id` is the base id for both the base and its
    // variants, so exclude the base document by `must_not policy_id: parentPolicyId`. Term-based
    // (no `prefix`), so it works with `search.allow_expensive_queries: false`. Every `.fleet-policies`
    // document carries `policy_base_id` (written on deploy and backfilled by the Fleet setup task).
    query: {
      bool: {
        filter: [{ term: { [POLICY_BASE_ID_FIELD]: parentPolicyId } }],
        must_not: [{ terms: { policy_id: [parentPolicyId, ...keepPolicyIds] } }],
      },
    },
    // Cleanup only; no reader needs the deletion visible synchronously, so avoid forcing a refresh.
    refresh: false,
  });
}

/**
 * Delete specific version-specific variant `.fleet-policies` documents identified by their full
 * `policy_id` (e.g. `"<parentId>#9.4"`). Only deletes documents written before `writtenBefore`,
 * which is enforced atomically inside the `deleteByQuery` itself so any racing deploy that stamps a
 * fresh `@timestamp` is excluded without a TOCTOU window.
 */
export async function deleteVersionSpecificFleetServerPoliciesForVersions(
  esClient: ElasticsearchClient,
  variantPolicyIds: string[],
  { writtenBefore }: { writtenBefore: string }
): Promise<void> {
  if (variantPolicyIds.length === 0) {
    return;
  }
  await esClient.deleteByQuery({
    index: AGENT_POLICY_INDEX,
    ignore_unavailable: true,
    query: {
      bool: {
        filter: [
          { terms: { policy_id: variantPolicyIds } },
          { range: { '@timestamp': { lt: writtenBefore } } },
        ],
      },
    },
    refresh: false,
  });
}

/**
 * Returns the set of agent minor versions (e.g. `"9.4"`) currently assigned to variant policies
 * for the given parent agent policy ids, keyed by parent id.
 *
 * Two-step approach, mirroring the sweep path so both paths are consistent:
 *   1. Query `.fleet-policies` (by `policy_base_id`) to enumerate the variant `policy_id`s that
 *      currently exist for these parents.
 *   2. Query `.fleet-agents` by those exact `policy_id` values — the same field the sweep uses —
 *      so agents enrolled by a downlevel fleet-server that may not have `policy_base_id` set are
 *      also counted. Querying directly on `.fleet-agents` by `policy_base_id` would miss them,
 *      reopening the Half-B gap for that subset. See https://github.com/elastic/kibana/issues/283077
 *
 * Used by `deployPolicies` to ensure that a parent policy update refreshes every variant that
 * actually serves an enrolled agent, not just those in the default bounded set.
 */
export async function getAgentAssignedVersionsForPolicies(
  esClient: ElasticsearchClient,
  parentPolicyIds: string[]
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();
  if (parentPolicyIds.length === 0) {
    return result;
  }

  // Step 1: enumerate the variant policy_ids that currently exist in .fleet-policies.
  // Driving from .fleet-policies is cheaper than a prefix/wildcard scan on .fleet-agents
  // and is compatible with `search.allow_expensive_queries: false`.
  const policiesResponse = await esClient.search<
    unknown,
    { variant_policy_ids: { buckets: Array<{ key: string }> } }
  >({
    index: AGENT_POLICY_INDEX,
    ignore_unavailable: true,
    size: 0,
    query: {
      bool: {
        filter: [{ terms: { [POLICY_BASE_ID_FIELD]: parentPolicyIds } }],
      },
    },
    aggs: {
      variant_policy_ids: {
        terms: {
          field: 'policy_id',
          size: parentPolicyIds.length * 100,
        },
      },
    },
  });

  const variantIds = (policiesResponse.aggregations?.variant_policy_ids?.buckets ?? [])
    .map((b) => b.key)
    .filter((id) => hasAgentVersionSuffix(id));

  if (variantIds.length === 0) {
    return result;
  }

  // Step 2: query .fleet-agents by the exact variant policy_ids — same field the sweep uses.
  // This catches agents enrolled by a downlevel fleet-server that have no policy_base_id.
  const agentsResponse = await esClient.search<
    unknown,
    { agents_by_policy_id: { buckets: Array<{ key: string }> } }
  >({
    index: '.fleet-agents',
    ignore_unavailable: true,
    size: 0,
    query: {
      bool: {
        filter: [{ terms: { policy_id: variantIds } }],
      },
    },
    aggs: {
      agents_by_policy_id: {
        terms: {
          field: 'policy_id',
          size: variantIds.length,
        },
      },
    },
  });

  const buckets = agentsResponse.aggregations?.agents_by_policy_id?.buckets ?? [];
  for (const { key } of buckets) {
    const { kind, baseId, version } = classifyPolicyId(key);
    // Only agent versions have a variant to compile, not the sentinel.
    if (kind !== 'agentVersion') continue;
    if (!result.has(baseId)) result.set(baseId, new Set());
    result.get(baseId)!.add(version);
  }
  return result;
}

const AGENT_COUNT_CHUNK_SIZE = 1000;

/**
 * Returns the number of agents (including inactive) currently assigned to each of the given full
 * variant policy ids (e.g. `"<parentId>#9.4"`). Any id absent from the result has zero agents.
 *
 * Queries `.fleet-agents` directly by `policy_id` so it picks up agents enrolled by a downlevel
 * fleet-server that may not have a `policy_base_id` field set yet.
 *
 * Deliberately includes inactive and unenrolled agents: an inactive agent still references the
 * variant document and would be stuck on a missing policy if the document were deleted before it
 * reactivates.
 */
export async function getAgentCountsForVariantPolicyIds(
  esClient: ElasticsearchClient,
  variantPolicyIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (variantPolicyIds.length === 0) {
    return counts;
  }

  // Chunk to avoid excessively large `terms` filters.
  for (let i = 0; i < variantPolicyIds.length; i += AGENT_COUNT_CHUNK_SIZE) {
    const chunk = variantPolicyIds.slice(i, i + AGENT_COUNT_CHUNK_SIZE);
    const response = await esClient.search<
      unknown,
      { agents_by_policy_id: { buckets: Array<{ key: string; doc_count: number }> } }
    >({
      index: '.fleet-agents',
      ignore_unavailable: true,
      size: 0,
      // No active/status filter: inactive and unenrolled agents block deletion too.
      query: { bool: { filter: [{ terms: { policy_id: chunk } }] } },
      aggs: {
        agents_by_policy_id: {
          terms: { field: 'policy_id', size: chunk.length },
        },
      },
    });
    for (const { key, doc_count } of response.aggregations?.agents_by_policy_id?.buckets ?? []) {
      counts.set(key, (counts.get(key) ?? 0) + doc_count);
    }
  }
  return counts;
}

export function hasAgentVersionConditionInInputTemplate(
  assetsMap: PackagePolicyAssetsMap
): boolean {
  let hasVersionConditionInInputTemplate = false;
  assetsMap?.forEach((assetBuffer: Buffer | undefined, assetPath: string) => {
    if (assetPath.endsWith('.hbs') && assetBuffer?.toString().includes('_meta.agent.version')) {
      hasVersionConditionInInputTemplate = true;
    }
  });
  return hasVersionConditionInInputTemplate;
}

export function hasAgentVersionCondition(
  pkgInfo: PackageInfo,
  assetsMap: PackagePolicyAssetsMap
): boolean {
  if (pkgInfo.conditions?.agent?.version) {
    return true;
  }
  return hasAgentVersionConditionInInputTemplate(assetsMap);
}
