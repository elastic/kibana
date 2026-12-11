/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STORE_PRESENCE_FIELD } from '../../calculate_esql_risk_scores';
import { normalizeModifierEntity } from '../utils/fetch_entities_by_ids';
import type { RiskScoreModifierEntity } from './pipeline_types';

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
          relationships: {
            resolution: { resolved_to: cell(row, 'entity.relationships.resolution.resolved_to') },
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
