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
  type RiskLevel,
} from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { firstValue, type EntityEnrichmentFields } from './fetch_entity_enrichment';

export type OriginEntityRisk = Pick<
  EntityEnrichmentFields,
  | 'riskLevel'
  | 'riskScoreChange'
  | 'riskScoreChangeSince'
  | 'resolutionRiskScore'
  | 'resolutionRiskLevel'
  | 'resolutionRiskScoreChange'
  | 'resolutionRiskScoreChangeSince'
>;

// Mirrors security_solution's `getRiskScoreTimeSeriesIndex`, which this plugin cannot depend on.
export const getRiskScoreIndex = (spaceId: string): string => `risk-score.risk-score-${spaceId}`;

interface EntityRiskRecord {
  'entity.id': string;
  'entity.risk.calculated_level'?: string | string[] | null;
  'entity.relationships.resolution.risk.calculated_score_norm'?: number | number[] | null;
  'entity.relationships.resolution.risk.calculated_level'?: string | string[] | null;
  'entity.relationships.resolution.resolved_to'?: string | string[] | null;
}

interface RiskScoreChangeRecord {
  entity_id: string;
  is_group: number;
  first_score: number | null;
  last_score: number | null;
  first_timestamp: string | null;
  score_count: number;
}

/** A score change and the timestamp of the first score it is measured from. */
interface RiskScoreChange {
  change: number;
  since: string;
}

/** Own and group score changes of one entity id; the group change exists only on a group's target. */
interface RiskScoreChanges {
  own?: RiskScoreChange;
  group?: RiskScoreChange;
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

const fetchEntityRiskRecords = async (
  esClient: IScopedClusterClient,
  entityIds: string[],
  entityStoreIndexName: string
): Promise<Map<string, EntityRiskRecord>> => {
  if (entityIds.length === 0) return new Map();

  const { names, params } = buildIdParams(entityIds);
  // Pinned to the local entity store through asInternalUser, like fetchEntityEnrichment.
  const { records } = await esClient.asInternalUser.helpers
    .esql({
      columnar: false,
      query: `SET unmapped_fields="nullify";
FROM ${entityStoreIndexName}
| WHERE entity.id IN (${names})
| KEEP entity.id, \`entity.risk.calculated_level\`, \`entity.relationships.resolution.risk.calculated_score_norm\`, \`entity.relationships.resolution.risk.calculated_level\`, \`entity.relationships.resolution.resolved_to\``,
      params,
    })
    .toRecords<EntityRiskRecord>();

  return new Map(records.map((record) => [record['entity.id'], record]));
};

/**
 * Reads the first and last risk score of each entity within [start, end], and when the first was
 * written, from the risk score time series, split into its own (base) scores and its group
 * (resolution) scores. Group scores
 * are written under the id of the group's target.
 */
const fetchRiskScoreChanges = async ({
  esClient,
  spaceId,
  entityIds,
  start,
  end,
}: {
  esClient: IScopedClusterClient;
  spaceId: string;
  entityIds: string[];
  start: string | number;
  end: string | number;
}): Promise<Map<string, RiskScoreChanges>> => {
  if (entityIds.length === 0) return new Map();

  const { names, params } = buildIdParams(entityIds);
  // As the current user, so the caller's index privileges and document level security on the
  // risk score index apply; pinned to the local project so CPS doesn't fan it out.
  const { records } = await esClient.asCurrentUser.helpers
    .esql({
      columnar: false,
      project_routing: PROJECT_ROUTING_ORIGIN,
      // A DSL filter rather than ES|QL literals, so date math such as `now-30d` is accepted.
      filter: { range: { '@timestamp': { gte: start, lte: end } } },
      query: `SET unmapped_fields="nullify";
FROM ${getRiskScoreIndex(spaceId)}
| WHERE host.risk.id_value IN (${names}) OR user.risk.id_value IN (${names}) OR service.risk.id_value IN (${names})
| EVAL entity_id = COALESCE(host.risk.id_value, user.risk.id_value, service.risk.id_value),
       id_field = COALESCE(host.risk.id_field, user.risk.id_field, service.risk.id_field),
       risk_score = COALESCE(host.risk.calculated_score_norm, user.risk.calculated_score_norm, service.risk.calculated_score_norm),
       is_group = CASE(COALESCE(host.risk.score_type, user.risk.score_type, service.risk.score_type) == "resolution", 1, 0)
| WHERE id_field == "entity.id" AND risk_score IS NOT NULL
| STATS first_score = FIRST(risk_score, @timestamp), last_score = LAST(risk_score, @timestamp), first_timestamp = MIN(@timestamp), score_count = COUNT(risk_score) BY entity_id, is_group`,
      params,
    })
    .toRecords<RiskScoreChangeRecord>();

  const changes = new Map<string, RiskScoreChanges>();
  for (const {
    entity_id: entityId,
    is_group: isGroup,
    first_score,
    last_score,
    first_timestamp,
    score_count,
  } of records) {
    // One score is not a change; a range with a single scoring run has no change to show.
    if (first_score == null || last_score == null || first_timestamp == null || score_count < 2) {
      continue;
    }
    const entry = changes.get(entityId) ?? {};
    entry[isGroup === 1 ? 'group' : 'own'] = {
      change: last_score - first_score,
      since: first_timestamp,
    };
    changes.set(entityId, entry);
  }
  return changes;
};

/**
 * Fetches the risk level, the score change within the graph's time range and, with an
 * Enterprise license, the resolution group's score, level and score change of the origin
 * entities: the origin entity and the actors of the origin events. Absent values are left out.
 * A failure only drops these fields, never the graph.
 */
export const fetchOriginEntityRisk = async ({
  esClient,
  logger,
  originEntityIds,
  entityStoreIndexName,
  spaceId,
  start,
  end,
  hasEntityResolutionLicense,
}: {
  esClient: IScopedClusterClient;
  logger: Logger;
  originEntityIds: string[];
  entityStoreIndexName: string | null;
  spaceId: string;
  start: string | number;
  end: string | number;
  hasEntityResolutionLicense: boolean;
}): Promise<Map<string, OriginEntityRisk>> => {
  if (originEntityIds.length === 0 || entityStoreIndexName == null) return new Map();

  const startedAt = Date.now();
  try {
    const originRecords = await fetchEntityRiskRecords(
      esClient,
      originEntityIds,
      entityStoreIndexName
    );

    // The group's risk lives on its target: the entity itself, or the one it resolves to.
    const groupTargetByOrigin = new Map<string, string>();
    if (hasEntityResolutionLicense) {
      for (const id of originEntityIds) {
        const resolvedTo = firstValue(
          originRecords.get(id)?.['entity.relationships.resolution.resolved_to']
        );
        groupTargetByOrigin.set(id, resolvedTo || id);
      }
    }
    const groupTargetIds = [...new Set(groupTargetByOrigin.values())];
    const missingTargetIds = groupTargetIds.filter((id) => !originRecords.has(id));

    const [targetRecords, scoreChanges] = await Promise.all([
      fetchEntityRiskRecords(esClient, missingTargetIds, entityStoreIndexName),
      fetchRiskScoreChanges({
        esClient,
        spaceId,
        entityIds: [...new Set([...originEntityIds, ...groupTargetIds])],
        start,
        end,
      }).catch((error) => {
        // A missing risk score index (risk engine never ran) or no read access to it lands here too.
        logger.debug(`Skipping origin entity risk score change: ${error.message}`);
        return new Map<string, RiskScoreChanges>();
      }),
    ]);

    const result = new Map<string, OriginEntityRisk>();
    for (const id of originEntityIds) {
      const risk: OriginEntityRisk = {};
      const riskLevel = toRiskLevel(originRecords.get(id)?.['entity.risk.calculated_level']);
      if (riskLevel) risk.riskLevel = riskLevel;
      const ownChange = scoreChanges.get(id)?.own;
      if (ownChange) {
        risk.riskScoreChange = ownChange.change;
        risk.riskScoreChangeSince = ownChange.since;
      }

      const targetId = groupTargetByOrigin.get(id);
      if (targetId) {
        const target = originRecords.get(targetId) ?? targetRecords.get(targetId);
        const groupScore = firstValue(
          target?.['entity.relationships.resolution.risk.calculated_score_norm']
        );
        if (groupScore != null) risk.resolutionRiskScore = groupScore;
        const groupLevel = toRiskLevel(
          target?.['entity.relationships.resolution.risk.calculated_level']
        );
        if (groupLevel) risk.resolutionRiskLevel = groupLevel;
        const groupChange = scoreChanges.get(targetId)?.group;
        if (groupChange) {
          risk.resolutionRiskScoreChange = groupChange.change;
          risk.resolutionRiskScoreChangeSince = groupChange.since;
        }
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
