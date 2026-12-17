/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pipe } from 'fp-ts/function';
import { map, uniq } from 'lodash/fp';
import type { Entity } from '@kbn/entity-store/common';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import type { ParsedResolutionScore } from './parse_esql_row';
import type { RiskScoreModifierEntity } from './pipeline_types';
import { RESOLVED_TO, aliasesOf, resolutionPageLimit, resolutionPages } from './resolution_scores';
import type { ResolutionScoring } from './resolution_scores';
import { applyResolutionModifiers } from './score_resolution_entities';

const ZERO_SCORE: Omit<ParsedResolutionScore, 'resolution_target_id'> = {
  alert_count: 0,
  score: 0,
  normalized_score: 0,
  risk_inputs: [],
  related_entities: [],
};

/**
 * Zeroing of resolution scores is needed for single-entity recalculation only. A full run does it
 * in its reset-to-zero stage.
 */
export async function zeroResolutionScores(
  scoring: ResolutionScoring,
  targetIds: string[]
): Promise<EntityRiskScoreRecord[]> {
  const { crudClient, pageTimings, entityType, now, calculationRunId, watchlistConfigs } = scoring;
  const targets = await previouslyScoredTargets(crudClient, targetIds);
  if (targets.size === 0) {
    return [];
  }
  const limit = resolutionPageLimit(scoring.pageSize);
  const filter = aliasesOf([...targets.keys()]);
  const rows = (await Array.fromAsync(resolutionPages(scoring, filter, limit))).flat();
  return applyResolutionModifiers({
    parsedScores: pipe(
      rows,
      map(({ targetId }) => targetId),
      uniq,
      map((targetId) => ({ ...ZERO_SCORE, resolution_target_id: targetId }))
    ),
    memberEntities: new Map<string, RiskScoreModifierEntity>([
      ...targets,
      ...rows.map(({ alias }) => [alias.entity.id, alias] as const),
    ]),
    now,
    entityType,
    calculationRunId,
    watchlistConfigs,
    pageTimings,
  });
}

async function previouslyScoredTargets(
  client: EntityUpdateClient,
  targetIds: string[]
): Promise<Map<string, RiskScoreModifierEntity>> {
  const { entities } = await client.listEntities({
    filter: { terms: { 'entity.id': targetIds } },
    size: targetIds.length,
    source: [
      'entity.id',
      'entity.attributes.watchlists',
      RESOLVED_TO,
      'asset.criticality',
      'entity.relationships.resolution.risk.calculated_score_norm',
    ],
  });
  return new Map(entities.filter(hasResolutionScore).flatMap(targetEntry));
}

function hasResolutionScore(target: Entity): boolean {
  return typeof target.entity?.relationships?.resolution?.risk?.calculated_score_norm === 'number';
}

function targetEntry(target: Entity): Array<[string, RiskScoreModifierEntity]> {
  const entity = normalizeModifierEntity(target);
  return entity?.entity?.id ? [[entity.entity.id, entity]] : [];
}
