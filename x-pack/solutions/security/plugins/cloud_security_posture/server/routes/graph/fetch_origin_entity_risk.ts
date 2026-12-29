/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient, Logger } from '@kbn/core/server';
import {
  PROJECT_ROUTING_ORIGIN,
  RISK_LEVELS,
  type ProjectRouting,
  type RiskLevel,
} from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { firstValue, type EntityEnrichmentFields } from './fetch_entity_enrichment';

/** A risk score and when it was written. */
interface ReferenceScore {
  score: number;
  at: string;
}

export interface OriginEntityRisk {
  riskLevel?: RiskLevel;
  /**
   * The resolution group's score, for an entity other entities resolve to: shown instead of its
   * own score, as the Entity Analytics grid and flyout do.
   */
  groupRiskScore?: number;
  /** The score the change is measured from: the last one in the 2h before the time range. */
  reference?: ReferenceScore;
  /**
   * The number of records the resolution group is resolved from: the target plus its aliases.
   * For an entity other entities resolve to, in resolved mode with `includeDetails`.
   */
  resolvedFromCount?: number;
}

// Mirrors security_solution's `getRiskScoreTimeSeriesIndex`, which this plugin cannot depend on.
export const getRiskScoreIndex = (spaceId: string): string => `risk-score.risk-score-${spaceId}`;

/** Width of the window before the time range the reference score is read from, as on the Entity Analytics home page. */
const REFERENCE_WINDOW_HOURS = 2;

interface EntityRiskRecord {
  'entity.id': string;
  'entity.risk.calculated_level'?: string | string[] | null;
  'entity.relationships.resolution.risk.calculated_score_norm'?: number | number[] | null;
  'entity.relationships.resolution.risk.calculated_level'?: string | string[] | null;
}

interface AliasCountRecord {
  'entity.relationships.resolution.resolved_to': string;
  alias_count: number;
}

interface ReferenceScoreRecord {
  entity_id: string;
  is_group: number;
  reference_score: number | null;
  reference_at: string | null;
}

const isRiskLevel = (value: string | null): value is RiskLevel =>
  value != null && (RISK_LEVELS as readonly string[]).includes(value);

const toRiskLevel = (value: string | string[] | null | undefined): RiskLevel | undefined => {
  const level = firstValue(value);
  return isRiskLevel(level) ? level : undefined;
};

const buildIdParams = (entityIds: string[]) => ({
  names: entityIds.map((_, i) => `?entityId${i}`).join(', '),
  params: entityIds.map((id, i) => ({ [`entityId${i}`]: id })),
});

/**
 * The start of the reference window: `REFERENCE_WINDOW_HOURS` before the range start, as an epoch
 * or as Elasticsearch date math on the start (`now-7d` → `now-7d-2h`, an ISO date → `<iso>||-2h`).
 */
export const getReferenceWindowStart = (start: string | number): string | number => {
  if (typeof start === 'number') return start - REFERENCE_WINDOW_HOURS * 60 * 60 * 1000;
  return start.startsWith('now') || start.includes('||')
    ? `${start}-${REFERENCE_WINDOW_HOURS}h`
    : `${start}||-${REFERENCE_WINDOW_HOURS}h`;
};

const fetchEntityRiskRecords = async (
  esClient: IScopedClusterClient,
  entityIds: string[],
  entityStoreIndexName: string
): Promise<Map<string, EntityRiskRecord>> => {
  const { names, params } = buildIdParams(entityIds);
  // Pinned to the local entity store through asInternalUser, like fetchEntityEnrichment.
  const { records } = await esClient.asInternalUser.helpers
    .esql({
      columnar: false,
      query: `SET unmapped_fields="nullify";
FROM ${entityStoreIndexName}
| WHERE entity.id IN (${names})
| KEEP entity.id, \`entity.risk.calculated_level\`, \`entity.relationships.resolution.risk.calculated_score_norm\`, \`entity.relationships.resolution.risk.calculated_level\``,
      params,
    })
    .toRecords<EntityRiskRecord>();

  return new Map(records.map((record) => [record['entity.id'], record]));
};

/**
 * Returns the number of aliases (entities resolved to it) of each id among `entityIds` that other
 * entities resolve to (resolution group targets). Ids without aliases are left out.
 */
const fetchAliasCounts = async (
  esClient: IScopedClusterClient,
  entityIds: string[],
  entityStoreIndexName: string
): Promise<Map<string, number>> => {
  const { names, params } = buildIdParams(entityIds);
  const { records } = await esClient.asInternalUser.helpers
    .esql({
      columnar: false,
      query: `SET unmapped_fields="nullify";
FROM ${entityStoreIndexName}
| WHERE \`entity.relationships.resolution.resolved_to\` IN (${names})
| STATS alias_count = COUNT(*) BY \`entity.relationships.resolution.resolved_to\``,
      params,
    })
    .toRecords<AliasCountRecord>();

  return new Map(
    records
      .filter(({ alias_count: aliasCount }) => aliasCount > 0)
      .map((record): [string, number] => [
        record['entity.relationships.resolution.resolved_to'],
        record.alias_count,
      ])
  );
};

/**
 * Reads the last own (base) and the last group (resolution) score of each entity in the 2h before
 * the time range, and when each was written. Group scores are written under the group target's id.
 */
const fetchReferenceScores = async ({
  esClient,
  spaceId,
  entityIds,
  start,
  projectRouting,
}: {
  esClient: IScopedClusterClient;
  spaceId: string;
  entityIds: string[];
  start: string | number;
  projectRouting?: ProjectRouting;
}): Promise<Map<string, { own?: ReferenceScore; group?: ReferenceScore }>> => {
  const { names, params } = buildIdParams(entityIds);
  // As the current user, so the caller's index privileges and document level security on the
  // risk score index apply. Under CPS it is pinned to the local project, where the risk engine writes.
  const { records } = await esClient.asCurrentUser.helpers
    .esql({
      columnar: false,
      ...(projectRouting ? { project_routing: PROJECT_ROUTING_ORIGIN } : {}),
      // A DSL filter rather than ES|QL literals, so date math such as `now-30d` is accepted. `lt`
      // because `lte` rounds date math up: `now-3d/d` would be the end of that day.
      filter: { range: { '@timestamp': { gte: getReferenceWindowStart(start), lt: start } } },
      query: `SET unmapped_fields="nullify";
FROM ${getRiskScoreIndex(spaceId)}
| WHERE host.risk.id_value IN (${names}) OR user.risk.id_value IN (${names}) OR service.risk.id_value IN (${names})
| EVAL entity_id = COALESCE(host.risk.id_value, user.risk.id_value, service.risk.id_value),
       id_field = COALESCE(host.risk.id_field, user.risk.id_field, service.risk.id_field),
       score = COALESCE(host.risk.calculated_score_norm, user.risk.calculated_score_norm, service.risk.calculated_score_norm),
       is_group = CASE(COALESCE(host.risk.score_type, user.risk.score_type, service.risk.score_type) == "resolution", 1, 0)
| WHERE id_field == "entity.id" AND score IS NOT NULL
| STATS reference_score = LAST(score, @timestamp), reference_at = MAX(@timestamp) BY entity_id, is_group`,
      params,
    })
    .toRecords<ReferenceScoreRecord>();

  const scores = new Map<string, { own?: ReferenceScore; group?: ReferenceScore }>();
  for (const {
    entity_id: entityId,
    is_group: isGroup,
    reference_score: score,
    reference_at: at,
  } of records) {
    if (score == null || at == null) continue;
    const entry = scores.get(entityId) ?? {};
    entry[isGroup === 1 ? 'group' : 'own'] = { score, at };
    scores.set(entityId, entry);
  }
  return scores;
};

/**
 * Fetches the risk shown on the cards of the origin entities (the origin entity and the actors of
 * the origin events), aligned with the Entity Analytics grid and flyout.
 *
 * In resolved mode (which requires an Enterprise license), an entity other entities resolve to
 * gets its resolution group's score, which replaces its own on the card and in the header badge.
 * With `includeDetails` (the interactive graph), each entity also gets its risk level and the
 * score its change is measured from, and an entity other entities resolve to gets the number of
 * records its group is resolved from. With neither, nothing is read.
 *
 * Absent values are left out. A failure only drops these fields, never the graph.
 */
export const fetchOriginEntityRisk = async ({
  esClient,
  logger,
  originEntityIds,
  entityStoreIndexName,
  spaceId,
  start,
  projectRouting,
  isResolvedMode,
  includeDetails,
}: {
  esClient: IScopedClusterClient;
  logger: Logger;
  originEntityIds: string[];
  entityStoreIndexName: string | null;
  spaceId: string;
  start: string | number;
  projectRouting?: ProjectRouting;
  isResolvedMode: boolean;
  includeDetails: boolean;
}): Promise<Map<string, OriginEntityRisk>> => {
  if (originEntityIds.length === 0 || entityStoreIndexName == null) return new Map();
  if (!isResolvedMode && !includeDetails) return new Map();

  const startedAt = Date.now();
  try {
    const [entityRecords, aliasCounts, referenceScores] = await Promise.all([
      fetchEntityRiskRecords(esClient, originEntityIds, entityStoreIndexName),
      isResolvedMode
        ? fetchAliasCounts(esClient, originEntityIds, entityStoreIndexName)
        : Promise.resolve(new Map<string, number>()),
      includeDetails
        ? fetchReferenceScores({
            esClient,
            spaceId,
            entityIds: originEntityIds,
            start,
            projectRouting,
          }).catch((error) => {
            // A missing risk score index (risk engine never ran) or no read access to it lands here
            // too: expected, so not a warning on every graph request.
            logger.debug(`Skipping origin entity risk score change: ${error.message}`);
            return new Map<string, { own?: ReferenceScore; group?: ReferenceScore }>();
          })
        : Promise.resolve(new Map<string, { own?: ReferenceScore; group?: ReferenceScore }>()),
    ]);

    const result = new Map<string, OriginEntityRisk>();
    for (const id of originEntityIds) {
      const record = entityRecords.get(id);
      const references = referenceScores.get(id);
      const aliasCount = aliasCounts.get(id);
      const groupRiskScore = aliasCounts.has(id)
        ? firstValue(record?.['entity.relationships.resolution.risk.calculated_score_norm'])
        : null;

      const risk: OriginEntityRisk = {};
      if (groupRiskScore != null) {
        risk.groupRiskScore = groupRiskScore;
      }
      if (includeDetails && aliasCount != null) {
        risk.resolvedFromCount = aliasCount + 1;
      }
      if (includeDetails && groupRiskScore != null) {
        // A group is compared with its last group score, else its last own one.
        const groupLevel = toRiskLevel(
          record?.['entity.relationships.resolution.risk.calculated_level']
        );
        if (groupLevel) risk.riskLevel = groupLevel;
        const reference = references?.group ?? references?.own;
        if (reference) risk.reference = reference;
      } else if (includeDetails) {
        const riskLevel = toRiskLevel(record?.['entity.risk.calculated_level']);
        if (riskLevel) risk.riskLevel = riskLevel;
        if (references?.own) risk.reference = references.own;
      }

      if (Object.keys(risk).length > 0) result.set(id, risk);
    }

    logger.debug(
      `Fetched origin entity risk for ${originEntityIds.length} entities in ${
        Date.now() - startedAt
      }ms`
    );
    return result;
  } catch (error) {
    logger.warn(`Failed to fetch origin entity risk: ${error.message}`);
    return new Map();
  }
};

/**
 * Applies an origin entity's risk to its enrichment: the group score replaces its own, and the
 * change is the current score minus the reference score.
 */
export const withOriginEntityRisk = (
  enrichment: EntityEnrichmentFields,
  { riskLevel, groupRiskScore, reference, resolvedFromCount }: OriginEntityRisk
): EntityEnrichmentFields => {
  const riskScore = groupRiskScore ?? enrichment.riskScore;
  return {
    ...enrichment,
    riskScore,
    ...(riskLevel ? { riskLevel } : {}),
    ...(resolvedFromCount != null ? { resolvedFromCount } : {}),
    ...(riskScore != null && reference
      ? { riskScoreChange: riskScore - reference.score, riskScoreChangeSince: reference.at }
      : {}),
  };
};
