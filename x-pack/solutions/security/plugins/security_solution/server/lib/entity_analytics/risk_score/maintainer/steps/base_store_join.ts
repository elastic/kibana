/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AssetCriticalityLevelEnum,
  type AssetCriticalityLevel,
} from '../../../../../../common/api/entity_analytics/asset_criticality/common.gen';
import { BASE_SCORE_ROW_COLUMNS, STORE_PRESENCE_FIELD } from '../../calculate_esql_risk_scores';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import type { RiskScoreModifierEntity } from './pipeline_types';

/**
 * Reads the entity store columns of the base score rows, keyed by entity ID.
 *
 * Rows of entities with no store document come back with every joined column null, so they are
 * left out: the result holds exactly the page's entities that exist in the store.
 */
export function readBaseStoreJoin(rows: unknown[][]): Map<string, RiskScoreModifierEntity> {
  const { idIndex, presenceIndex, criticalityIndex, watchlistsIndex } = findColumnIndexes();
  const entities = new Map<string, RiskScoreModifierEntity>();

  for (const row of rows) {
    const entityId = row[idIndex];
    if (typeof entityId === 'string' && row[presenceIndex] != null) {
      const criticality = row[criticalityIndex];
      const entity = normalizeModifierEntity({
        entity: { id: entityId, attributes: { watchlists: row[watchlistsIndex] } },
        asset: { criticality: isCriticalityLevel(criticality) ? criticality : undefined },
      });
      // The normalizer returns nothing only for an empty entity ID, which no store document has.
      if (entity) {
        entities.set(entityId, entity);
      }
    }
  }

  return entities;
}

// Positions come from the column list the query keeps, so the reader and the query cannot drift.
function findColumnIndexes() {
  return {
    idIndex: BASE_SCORE_ROW_COLUMNS.indexOf('entity.id'),
    presenceIndex: BASE_SCORE_ROW_COLUMNS.indexOf(STORE_PRESENCE_FIELD),
    criticalityIndex: BASE_SCORE_ROW_COLUMNS.indexOf('asset.criticality'),
    watchlistsIndex: BASE_SCORE_ROW_COLUMNS.indexOf('entity.attributes.watchlists'),
  };
}

const CRITICALITY_LEVELS = new Set<string>(Object.values(AssetCriticalityLevelEnum));

// A set lookup rather than the zod schema, which is measurably slow per row on this hot path.
// Stricter than `fetchEntitiesByIds`, which passes the stored value through.
function isCriticalityLevel(value: unknown): value is AssetCriticalityLevel {
  return typeof value === 'string' && CRITICALITY_LEVELS.has(value);
}
