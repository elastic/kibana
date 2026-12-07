/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AssetCriticalityLevelEnum,
  type api_entity_analytics_asset_criticality_common_gen_AssetCriticalityLevel as AssetCriticalityLevel,
} from '@kbn/security-solution-entity-analytics-common';
import { BASE_SCORE_ROW_COLUMNS, STORE_PRESENCE_FIELD } from '../../calculate_esql_risk_scores';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import type { RiskScoreModifierEntity } from './pipeline_types';

/** Returns the entities of a joined base score page that exist in the store, keyed by entity ID. */
export function readBaseStoreJoin(rows: unknown[][]): Map<string, RiskScoreModifierEntity> {
  const { idIndex, presenceIndex, criticalityIndex, watchlistsIndex } = findColumnIndexes();
  const entities = new Map<string, RiskScoreModifierEntity>();

  for (const row of rows) {
    const entityId = row[idIndex];
    if (typeof entityId === 'string' && entityId !== '' && row[presenceIndex] != null) {
      const criticality = row[criticalityIndex];
      const entity = normalizeModifierEntity({
        entity: { id: entityId, attributes: { watchlists: row[watchlistsIndex] } },
        asset: { criticality: isCriticalityLevel(criticality) ? criticality : undefined },
      });
      if (entity) {
        entities.set(entityId, entity);
      }
    }
  }

  return entities;
}

function findColumnIndexes() {
  return {
    idIndex: BASE_SCORE_ROW_COLUMNS.indexOf('entity.id'),
    presenceIndex: BASE_SCORE_ROW_COLUMNS.indexOf(STORE_PRESENCE_FIELD),
    criticalityIndex: BASE_SCORE_ROW_COLUMNS.indexOf('asset.criticality'),
    watchlistsIndex: BASE_SCORE_ROW_COLUMNS.indexOf('entity.attributes.watchlists'),
  };
}

const CRITICALITY_LEVELS = new Set<string>(Object.values(AssetCriticalityLevelEnum));

// This check is a set lookup and not the zod schema, because it runs for every row of every page.
function isCriticalityLevel(value: unknown): value is AssetCriticalityLevel {
  return typeof value === 'string' && CRITICALITY_LEVELS.has(value);
}
