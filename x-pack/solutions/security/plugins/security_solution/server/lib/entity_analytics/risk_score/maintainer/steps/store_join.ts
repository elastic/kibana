/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STORE_PRESENCE_FIELD } from '../../calculate_esql_risk_scores';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import type { RiskScoreModifierEntity, StoredRisk } from './pipeline_types';

/** Returns the entities of a joined score page that exist in the store, keyed by entity ID. */
export function readStoreJoin(
  rows: unknown[][],
  columns: readonly string[]
): Map<string, RiskScoreModifierEntity> {
  const positions = new Map(columns.map((name, index): [string, number] => [name, index]));
  const cell = (row: unknown[], name: string): unknown => {
    const position = positions.get(name);
    return position === undefined ? undefined : row[position];
  };
  const storedRisk = (row: unknown[], prefix: string) => ({
    calculated_level: cell(row, `${prefix}.calculated_level`),
    calculated_score: cell(row, `${prefix}.calculated_score`),
    calculated_score_norm: cell(row, `${prefix}.calculated_score_norm`),
  });
  const entities = new Map<string, RiskScoreModifierEntity>();

  for (const row of rows) {
    const entityId = cell(row, 'entity.id');
    if (
      typeof entityId === 'string' &&
      entityId !== '' &&
      cell(row, STORE_PRESENCE_FIELD) != null
    ) {
      const entity = normalizeModifierEntity({
        entity: {
          id: entityId,
          attributes: { watchlists: cell(row, 'entity.attributes.watchlists') },
          risk: storedRisk(row, 'entity.risk'),
          relationships: {
            resolution: {
              resolved_to: cell(row, 'entity.relationships.resolution.resolved_to'),
              risk: storedRisk(row, 'entity.relationships.resolution.risk'),
            },
          },
        },
        asset: { criticality: cell(row, 'asset.criticality') },
      });
      if (entity) {
        entities.set(entityId, entity);
      }
    }
  }

  return entities;
}

// The store keeps scores as `float`, so a stored score equals the new one rounded to single
// precision.
export const scoreChanged = (score: EntityRiskScoreRecord, stored: StoredRisk | undefined) =>
  stored?.calculated_level !== score.calculated_level ||
  stored?.calculated_score !== Math.fround(score.calculated_score) ||
  stored?.calculated_score_norm !== Math.fround(score.calculated_score_norm);
