/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import type { Logger } from '@kbn/logging';
import { getErrorMessage } from '../../../../../common';
import { ENTITY_ID_FIELD } from '../../../../../common/domain/definitions/common_fields';
import { USER_ENTITY_NAMESPACE } from '../../../../../common/domain/definitions/user_entity_constants';
import { EntityType } from '../../../../../common/domain/definitions/entity_schema';
import { getBuiltInEntityDefinition } from '../../../../../common/domain/definitions/registry';
import { getFieldValue } from '../../../../../common/domain/euid/commons';
import { getEuidSourceFields } from '../../../../../common/domain/euid/identity_fields';
import { getEuidFromEntityRecord } from '../../../../../common/domain/euid/memory';
import { executeEsqlQuery, isPartialEsqlResponse } from '../../../../infra/elasticsearch/esql';
import { searchEntitiesByIds } from '../../../../infra/elasticsearch/resolution';
import { ResolutionSearchTruncatedError } from '../../../errors';
import type { ResolutionClient } from '../../resolution_client';
import { selectTarget, type TargetSelectionEntity } from '../../target_selection';
import type { MaintainerTelemetryClient } from '../../../../tasks/entity_maintainers/maintainer_telemetry_client';
import type { PerRuleState } from '../maintainers/automated_resolution/types';
import { isExpressionMatchSpec, type MatcherSpec } from '../rule_registry';
import {
  EMPTY_SCAN_WATERMARK,
  ENTITY_NAMESPACE_FIELD,
  GROUP_SIZE_CEILING,
  MATCH_GROUP_COLUMNS,
  MATCHER_CANDIDATE_PAGE_SIZE,
  MATCHER_PAGE_SIZE,
  RESOLVED_TO_FIELD,
  WATERMARK_COLUMN,
} from './constants';
import {
  buildCandidateValuesQuery,
  buildMatchGroupsQuery,
  buildNewerEntityQuery,
  buildWatermarkQuery,
} from './query';

export interface RunEsqlMatcherDeps {
  state: PerRuleState;
  esClient: ElasticsearchClient;
  logger: Logger;
  resolutionClient: ResolutionClient;
  signal: AbortSignal;
  telemetry: MaintainerTelemetryClient;
  spec: MatcherSpec;
  ruleId: string;
  pageSize?: number;
  /**
   * Entity ids written earlier in this maintainer tick (this rule or a previous
   * one). Groups that overlap these ids are skipped so we do not write against
   * documents Elasticsearch has not refreshed yet.
   */
  mutatedIds?: Set<string>;
  index: string;
  /** Telemetry scope value; defaults to `ruleId`. Keeps per-deployment ids out of telemetry. */
  telemetryRuleId?: string;
}

export interface MatchGroupRow {
  matchValue: string;
  unresolvedIds: string[];
  unresolvedNamespaces: string[];
  existingTargetIds: string[];
  unresolvedCount: number;
  unresolvedLocalCount: number;
  groupSize: number;
}

export interface FetchedEntity extends TargetSelectionEntity {
  resolvedTo?: string;
}

export type MatchGroupVerdict =
  | 'oversized'
  | 'same_namespace_duplicates'
  | 'nothing_to_link'
  | 'candidate';

interface BucketStats {
  resolutionsCreated: number;
  skippedAmbiguousBuckets: number;
  skippedOversizedBuckets: number;
  skippedNoopBuckets: number;
  skippedBlockedBuckets: number;
  skippedStaleOverlapBuckets: number;
  skippedTruncatedBuckets: number;
  cascadeRetargeted: number;
  cascadesBlocked: number;
  failedBuckets: number;
  appliedBuckets: number;
  examinedBuckets: number;
  oversized101To1000: number;
  oversized1001To10000: number;
  oversizedOver10000: number;
  oversizedLargestGroup: number;
}

const emptyStats = (): BucketStats => ({
  resolutionsCreated: 0,
  skippedAmbiguousBuckets: 0,
  skippedOversizedBuckets: 0,
  skippedNoopBuckets: 0,
  skippedBlockedBuckets: 0,
  skippedStaleOverlapBuckets: 0,
  skippedTruncatedBuckets: 0,
  cascadeRetargeted: 0,
  cascadesBlocked: 0,
  failedBuckets: 0,
  appliedBuckets: 0,
  examinedBuckets: 0,
  oversized101To1000: 0,
  oversized1001To10000: 0,
  oversizedOver10000: 0,
  oversizedLargestGroup: 0,
});

const recordOversizedGroup = (stats: BucketStats, groupSize: number): void => {
  stats.skippedOversizedBuckets++;
  if (groupSize > stats.oversizedLargestGroup) {
    stats.oversizedLargestGroup = groupSize;
  }
  if (groupSize <= 1000) {
    stats.oversized101To1000++;
  } else if (groupSize <= 10000) {
    stats.oversized1001To10000++;
  } else {
    stats.oversizedOver10000++;
  }
};

export async function runEsqlMatcherRule(deps: RunEsqlMatcherDeps): Promise<PerRuleState> {
  const { state, esClient, logger, resolutionClient, signal, telemetry, spec, ruleId, index } =
    deps;
  const pageSize = deps.pageSize ?? MATCHER_PAGE_SIZE;
  const mutatedIds = deps.mutatedIds ?? new Set<string>();

  const maxTimestamp = await readWatermarkCandidate(
    esClient,
    index,
    spec,
    state.lastProcessedTimestamp,
    signal
  );

  if (signal.aborted) {
    logger.debug(`Aborted ${ruleId} before match-group pagination`);
    return state;
  }

  const stats = emptyStats();
  // Custom rules keep the single-query scan: their expressions can trip the
  // candidate step on multi-valued fields (see the follow-up on custom rules).
  const useCandidateValues = !isExpressionMatchSpec(spec);
  const candidatePageSize = Math.min(pageSize, MATCHER_CANDIDATE_PAGE_SIZE);
  // A newer entity, resolved or not, is a new group member, so nothing newer
  // means no group can have a new member. An unresolved one is already known
  // from the watermark query, so only its absence needs the extra check.
  const nothingNew =
    state.lastProcessedTimestamp !== null &&
    maxTimestamp === null &&
    !(await hasNewerEntity(esClient, index, spec, state.lastProcessedTimestamp, signal));
  if (nothingNew) {
    logger.debug(`${ruleId}: no entities newer than the watermark, skipping match groups`);
  }
  let afterMatchValue: string | undefined;

  while (!nothingNew && !signal.aborted) {
    let rows: MatchGroupRow[];
    let isLastPage: boolean;
    let nextAfterMatchValue: string | undefined;

    if (useCandidateValues) {
      const candidates = await readCandidateValues({
        esClient,
        index,
        spec,
        afterMatchValue,
        watermark: state.lastProcessedTimestamp,
        pageSize: candidatePageSize,
        signal,
        ruleId,
      });
      if (candidates.length === 0) {
        break;
      }

      const query = buildMatchGroupsQuery({
        index,
        spec,
        watermark: state.lastProcessedTimestamp,
        pageSize: candidates.length,
        matchValues: candidates,
      });
      const response = await executeEsqlQuery({ esClient, query, signal });
      assertCompleteEsqlResults(response, ruleId);
      rows = parseMatchGroupRows(response);
      isLastPage = candidates.length < candidatePageSize;
      nextAfterMatchValue = candidates[candidates.length - 1];
    } else {
      const query = buildMatchGroupsQuery({
        index,
        spec,
        afterMatchValue,
        watermark: state.lastProcessedTimestamp,
        pageSize,
      });
      const response = await executeEsqlQuery({ esClient, query, signal });
      assertCompleteEsqlResults(response, ruleId);
      rows = parseMatchGroupRows(response);
      isLastPage = rows.length < pageSize;
      nextAfterMatchValue = rows[rows.length - 1]?.matchValue;
    }

    for (const row of rows) {
      if (signal.aborted) {
        logger.debug(`Aborted ${ruleId} while resolving match groups`);
        return state;
      }
      await resolveMatchGroup(row, {
        esClient,
        index,
        resolutionClient,
        logger,
        stats,
        spec,
        ruleId,
        mutatedIds,
      });
    }

    if (isLastPage || !nextAfterMatchValue) {
      break;
    }
    afterMatchValue = nextAfterMatchValue;
  }

  if (signal.aborted) {
    return state;
  }

  const skippedBuckets =
    stats.skippedAmbiguousBuckets +
    stats.skippedOversizedBuckets +
    stats.skippedNoopBuckets +
    stats.skippedBlockedBuckets +
    stats.skippedStaleOverlapBuckets +
    stats.skippedTruncatedBuckets;

  logger.info(
    `${ruleId}: ${stats.resolutionsCreated} links, ${stats.cascadeRetargeted} cascade retargets, ${stats.cascadesBlocked} cascades blocked, ${stats.skippedAmbiguousBuckets} ambiguous skips, ${stats.skippedOversizedBuckets} oversized skips, ${stats.skippedNoopBuckets} no-op skips, ${stats.skippedBlockedBuckets} blocked skips, ${stats.skippedStaleOverlapBuckets} stale-overlap skips, ${stats.skippedTruncatedBuckets} truncated skips, ${stats.failedBuckets} failed`
  );

  telemetry.report({
    scope: { kind: 'rule', value: deps.telemetryRuleId ?? ruleId },
    funnel: {
      scanned: stats.examinedBuckets,
      qualified: stats.appliedBuckets + skippedBuckets,
      applied: stats.appliedBuckets,
      skipped: skippedBuckets,
      failed: stats.failedBuckets,
    },
    breakdown: [
      { name: 'examined', count: stats.examinedBuckets },
      { name: 'links_created', count: stats.resolutionsCreated },
      { name: 'cascade_retargeted', count: stats.cascadeRetargeted },
      { name: 'cascades_blocked', count: stats.cascadesBlocked },
      { name: 'ambiguous_skips', count: stats.skippedAmbiguousBuckets },
      { name: 'oversized_skips', count: stats.skippedOversizedBuckets },
      { name: 'oversized_101_1000', count: stats.oversized101To1000 },
      { name: 'oversized_1001_10000', count: stats.oversized1001To10000 },
      { name: 'oversized_over_10000', count: stats.oversizedOver10000 },
      // oversized_largest_group is a size (max declined groupSize), not a count of buckets.
      { name: 'oversized_largest_group', count: stats.oversizedLargestGroup },
      { name: 'noop_skips', count: stats.skippedNoopBuckets },
      { name: 'blocked_skips', count: stats.skippedBlockedBuckets },
      { name: 'stale_overlap_skips', count: stats.skippedStaleOverlapBuckets },
      { name: 'truncated_skips', count: stats.skippedTruncatedBuckets },
    ],
  });

  // Oversized groups and truncated alias trees still advance the watermark:
  // those sizes do not shrink, so holding would pin the entire rule.
  // Stale-overlap skips and failures do hold it so we retry.
  const holdWatermark = stats.failedBuckets > 0 || stats.skippedStaleOverlapBuckets > 0;

  // A first scan that found no candidates still leaves the full-scan queue
  // (see EMPTY_SCAN_WATERMARK); every other case keeps the watermark as is.
  const emptyFirstScan = state.lastProcessedTimestamp === null && maxTimestamp === null;
  const advancedWatermark = emptyFirstScan
    ? EMPTY_SCAN_WATERMARK
    : (maxTimestamp ?? state.lastProcessedTimestamp);

  return {
    lastProcessedTimestamp: holdWatermark ? state.lastProcessedTimestamp : advancedWatermark,
    lastRun: {
      resolutionsCreated: stats.resolutionsCreated,
      skippedAmbiguousBuckets: stats.skippedAmbiguousBuckets,
      skippedOversizedBuckets: stats.skippedOversizedBuckets,
      skippedNoopBuckets: stats.skippedNoopBuckets,
      cascadeRetargeted: stats.cascadeRetargeted,
      cascadesBlocked: stats.cascadesBlocked,
    },
  };
}

async function readCandidateValues({
  esClient,
  index,
  spec,
  afterMatchValue,
  watermark,
  pageSize,
  signal,
  ruleId,
}: {
  esClient: ElasticsearchClient;
  index: string;
  spec: MatcherSpec;
  afterMatchValue: string | undefined;
  watermark: string | null;
  pageSize: number;
  signal: AbortSignal;
  ruleId: string;
}): Promise<string[]> {
  const query = buildCandidateValuesQuery({ index, spec, afterMatchValue, watermark, pageSize });
  const response = await executeEsqlQuery({ esClient, query, signal });
  assertCompleteEsqlResults(response, ruleId);
  const matchValueIdx = requireColumn(response, MATCH_GROUP_COLUMNS.matchValue);
  return response.values.flatMap((row) => {
    const value = row[matchValueIdx];
    return value == null || value === '' ? [] : [String(value)];
  });
}

async function hasNewerEntity(
  esClient: ElasticsearchClient,
  index: string,
  spec: MatcherSpec,
  watermark: string,
  signal: AbortSignal
): Promise<boolean> {
  const query = buildNewerEntityQuery({ index, spec, watermark });
  const response = await executeEsqlQuery({ esClient, query, signal });
  assertCompleteEsqlResults(response, 'newer entity');
  return response.values.length > 0;
}

async function readWatermarkCandidate(
  esClient: ElasticsearchClient,
  index: string,
  spec: MatcherSpec,
  watermark: string | null,
  signal: AbortSignal
): Promise<string | null> {
  const query = buildWatermarkQuery({ index, spec, watermark });
  const response = await executeEsqlQuery({ esClient, query, signal });
  assertCompleteEsqlResults(response, 'watermark');
  const maxTsIndex = requireColumn(response, WATERMARK_COLUMN);
  if (response.values.length === 0) {
    return null;
  }
  return toTimestamp(response.values[0][maxTsIndex]);
}

// A `local` user id is `user:<user.name>@<host.id>@local`, one per user name per
// host, so several `local` entities sharing a value are not a collision.
function countNonLocalUnresolved(row: MatchGroupRow): {
  entityCount: number;
  namespaceCount: number;
} {
  return {
    entityCount: row.unresolvedCount - row.unresolvedLocalCount,
    namespaceCount: row.unresolvedNamespaces.filter(
      (namespace) => namespace !== USER_ENTITY_NAMESPACE.Local
    ).length,
  };
}

/** What the engine does with a group before reading any entity: the checks that need only the row. */
export function classifyMatchGroup(
  row: MatchGroupRow,
  declineSameNamespaceDuplicates: boolean
): MatchGroupVerdict {
  if (row.groupSize > GROUP_SIZE_CEILING) {
    return 'oversized';
  }

  // Same-namespace duplicates are declined by default (two AD emails + one Okta
  // must not make Okta the target). SID rules set this false: a SID names one
  // account, so duplicates are identifier drift, not a collision. Well-known
  // SIDs are excluded at query time so LocalSystem never reaches this path.
  const nonLocal = countNonLocalUnresolved(row);
  if (declineSameNamespaceDuplicates && nonLocal.namespaceCount < nonLocal.entityCount) {
    return 'same_namespace_duplicates';
  }

  if (row.unresolvedIds.length < 2 && row.existingTargetIds.length === 0) {
    return 'nothing_to_link';
  }

  return 'candidate';
}

/** Picks the target and aliases for a candidate group; null when no linkable entity was fetched. */
export function planMatchGroupLink(
  row: MatchGroupRow,
  entities: Map<string, FetchedEntity>
): { target: FetchedEntity; aliasIds: string[] } | null {
  const unresolved = row.unresolvedIds
    .map((id) => entities.get(id))
    .filter((entity): entity is FetchedEntity => entity != null);
  const existingTargets = row.existingTargetIds
    .map((id) => entities.get(id))
    .filter((entity): entity is FetchedEntity => entity != null);

  // Drop mid-chain aliases: cascadeLinkEntities rejects them as a target.
  const linkable = [...unresolved, ...existingTargets.filter((entity) => !entity.resolvedTo)];
  const candidates = uniqueById(linkable);
  if (candidates.length === 0) {
    return null;
  }

  const target = selectTarget(candidates);
  const aliasIds = candidates
    .map((entity) => entity.entityId)
    .filter((id) => id !== target.entityId);
  return { target, aliasIds };
}

async function resolveMatchGroup(
  row: MatchGroupRow,
  deps: {
    esClient: ElasticsearchClient;
    index: string;
    resolutionClient: ResolutionClient;
    logger: Logger;
    stats: BucketStats;
    spec: MatcherSpec;
    ruleId: string;
    mutatedIds: Set<string>;
  }
): Promise<void> {
  const { logger, stats, ruleId, resolutionClient, mutatedIds } = deps;
  const declineSameNamespaceDuplicates = deps.spec.declineSameNamespaceDuplicates !== false;
  stats.examinedBuckets++;

  const verdict = classifyMatchGroup(row, declineSameNamespaceDuplicates);
  if (verdict === 'oversized') {
    recordOversizedGroup(stats, row.groupSize);
    logger.warn(
      `${ruleId}: declining oversized bucket '${row.matchValue}' with ${row.groupSize} entities (ceiling ${GROUP_SIZE_CEILING})`
    );
    return;
  }

  if (verdict === 'same_namespace_duplicates') {
    const nonLocal = countNonLocalUnresolved(row);
    stats.skippedAmbiguousBuckets++;
    logger.warn(
      `${ruleId}: declining ambiguous bucket '${row.matchValue}': ${nonLocal.entityCount} unresolved entities across ${nonLocal.namespaceCount} namespaces (${row.unresolvedLocalCount} local not counted)`
    );
    return;
  }

  if (verdict === 'nothing_to_link') {
    stats.skippedNoopBuckets++;
    return;
  }

  const groupIds = [...row.unresolvedIds, ...row.existingTargetIds];
  if (groupIds.some((id) => mutatedIds.has(id))) {
    stats.skippedStaleOverlapBuckets++;
    logger.debug(
      `${ruleId}: skipping bucket '${row.matchValue}' overlapping ids written earlier this tick`
    );
    return;
  }

  try {
    const idsToFetch = [...new Set(groupIds)];
    const entities = await fetchEntities(deps.esClient, deps.index, idsToFetch);
    const plan = planMatchGroupLink(row, entities);
    if (!plan) {
      stats.skippedNoopBuckets++;
      logger.warn(
        `${ruleId}: expected entities for bucket '${row.matchValue}' but Elasticsearch returned none`
      );
      return;
    }

    const { target, aliasIds } = plan;
    if (aliasIds.length === 0) {
      stats.skippedNoopBuckets++;
      logger.debug(`${ruleId}: no-op bucket '${row.matchValue}' (already resolved)`);
      return;
    }

    // Do not pass `signal` into cascade writes. `_bulk` is not atomic: aborting
    // mid-flight can move a subset of aliases and leave a split graph. Let this
    // one write finish, then honor abort before the next group.
    const result = await resolutionClient.cascadeLinkEntities(target.entityId, aliasIds);
    stats.resolutionsCreated += result.linked.length;
    stats.cascadeRetargeted += result.retargeted.length;
    stats.cascadesBlocked += result.cascadesBlocked;
    if (result.linked.length > 0 || result.retargeted.length > 0) {
      stats.appliedBuckets++;
      for (const id of [target.entityId, ...result.linked, ...result.retargeted]) {
        mutatedIds.add(id);
      }
    } else if (result.cascadesBlocked > 0) {
      stats.skippedBlockedBuckets++;
    }
  } catch (err) {
    if (err instanceof ResolutionSearchTruncatedError) {
      stats.skippedTruncatedBuckets++;
      logger.warn(
        `${ruleId}: declining truncated alias tree for bucket '${
          row.matchValue
        }': ${getErrorMessage(err)}`
      );
      return;
    }
    stats.failedBuckets++;
    logger.warn(`${ruleId}: failed to resolve bucket '${row.matchValue}': ${getErrorMessage(err)}`);
  }
}

const userDefinition = getBuiltInEntityDefinition(EntityType.enum.user);

/** Fields needed to recompute an entity's id from its stored record. */
const CURRENT_ID_SOURCE_FIELDS = (() => {
  const { identitySourceFields, evaluationSourceFields } = getEuidSourceFields(userDefinition);
  return [...identitySourceFields, ...evaluationSourceFields];
})();

export async function fetchEntities(
  esClient: ElasticsearchClient,
  index: string,
  entityIds: string[]
): Promise<Map<string, FetchedEntity>> {
  const entities = new Map<string, FetchedEntity>();
  if (entityIds.length === 0) {
    return entities;
  }

  const response = await searchEntitiesByIds(esClient, {
    index,
    entityIdField: ENTITY_ID_FIELD,
    entityIds,
    source: [
      ENTITY_ID_FIELD,
      ENTITY_NAMESPACE_FIELD,
      RESOLVED_TO_FIELD,
      ...CURRENT_ID_SOURCE_FIELDS,
    ],
  });

  for (const hit of response.hits.hits) {
    const source = hit._source;
    const entityId = getFieldValue(source, ENTITY_ID_FIELD);
    if (!entityId) {
      continue;
    }
    entities.set(entityId, {
      entityId,
      namespace: getFieldValue(source, ENTITY_NAMESPACE_FIELD) ?? '',
      resolvedTo: getFieldValue(source, RESOLVED_TO_FIELD),
      isCurrentId: getEuidFromEntityRecord(userDefinition, source) === entityId,
    });
  }

  return entities;
}

export function parseMatchGroupRows(response: ESQLSearchResponse): MatchGroupRow[] {
  const matchValueIdx = requireColumn(response, MATCH_GROUP_COLUMNS.matchValue);
  const idsIdx = requireColumn(response, MATCH_GROUP_COLUMNS.ids);
  const nsIdx = requireColumn(response, MATCH_GROUP_COLUMNS.unresolvedNs);
  const targetsIdx = requireColumn(response, MATCH_GROUP_COLUMNS.existingTargets);
  const unresolvedNIdx = requireColumn(response, MATCH_GROUP_COLUMNS.unresolvedN);
  const unresolvedLocalNIdx = requireColumn(response, MATCH_GROUP_COLUMNS.unresolvedLocalN);
  const nIdx = requireColumn(response, MATCH_GROUP_COLUMNS.totalN);

  return response.values.flatMap((row) => {
    const matchValue = row[matchValueIdx];
    if (matchValue == null || matchValue === '') {
      return [];
    }
    return [
      {
        matchValue: String(matchValue),
        unresolvedIds: toStringArray(row[idsIdx]),
        unresolvedNamespaces: toStringArray(row[nsIdx]),
        existingTargetIds: toStringArray(row[targetsIdx]),
        unresolvedCount: toNumber(row[unresolvedNIdx]),
        unresolvedLocalCount: toNumber(row[unresolvedLocalNIdx]),
        groupSize: toNumber(row[nIdx]),
      },
    ];
  });
}

function assertCompleteEsqlResults(response: ESQLSearchResponse, context: string): void {
  if (isPartialEsqlResponse(response)) {
    throw new Error(`${context}: ES|QL returned partial results; watermark will not advance`);
  }
}

function requireColumn(response: ESQLSearchResponse, name: string): number {
  const index = columnIndex(response, name);
  if (index < 0) {
    throw new Error(`ES|QL match-group response missing column '${name}'`);
  }
  return index;
}

function columnIndex(response: ESQLSearchResponse, name: string): number {
  return response.columns.findIndex((column) => column.name === name);
}

function toStringArray(value: unknown): string[] {
  if (value == null) {
    return [];
  }
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item) => item != null && item !== '').map(String);
}

function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toTimestamp(value: unknown): string | null {
  if (value == null) {
    return null;
  }
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return null;
}

function uniqueById<T extends { entityId: string }>(entities: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const entity of entities) {
    if (seen.has(entity.entityId)) {
      continue;
    }
    seen.add(entity.entityId);
    unique.push(entity);
  }
  return unique;
}
