/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityUpdateClient } from '@kbn/entity-store/server';
import { CriticalityLevels } from '../../../../../../common/entity_analytics/asset_criticality/constants';
import type {
  EntityStoreModifierSource,
  RiskScoreModifierEntity,
  StoredRisk,
  StoredRiskSource,
} from '../steps/pipeline_types';
import type { ScopedLogger } from './with_log_context';
import { MAX_ENTITY_SEARCH_PAGE_SIZE } from '../../constants';

interface FetchEntitiesByIdsParams {
  crudClient: EntityUpdateClient;
  entityIds: string[];
  logger: ScopedLogger;
  errorContext: string;
  onError?: () => void;
  strict?: boolean;
}

const normalizeWatchlists = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.filter((watchlistId): watchlistId is string => typeof watchlistId === 'string');
  }
  if (typeof value === 'string') {
    return [value];
  }
  return [];
};

const normalizeStoredRisk = (risk: StoredRiskSource | undefined): StoredRisk | undefined =>
  risk && {
    calculated_level: typeof risk.calculated_level === 'string' ? risk.calculated_level : undefined,
    calculated_score: typeof risk.calculated_score === 'number' ? risk.calculated_score : undefined,
    calculated_score_norm:
      typeof risk.calculated_score_norm === 'number' ? risk.calculated_score_norm : undefined,
  };

export const normalizeModifierEntity = (
  entity: EntityStoreModifierSource | undefined
): RiskScoreModifierEntity | undefined => {
  if (!entity) {
    return undefined;
  }
  const id = entity.entity?.id;
  if (!id) {
    return undefined;
  }

  const watchlists = normalizeWatchlists(entity.entity?.attributes?.watchlists);
  const resolvedTo = entity.entity?.relationships?.resolution?.resolved_to;
  const criticality = Object.values(CriticalityLevels).find(
    (level) => level === entity.asset?.criticality
  );

  return {
    entity: {
      id,
      attributes: {
        watchlists,
      },
      risk: normalizeStoredRisk(entity.entity?.risk),
      relationships: {
        resolution: {
          resolved_to: typeof resolvedTo === 'string' ? resolvedTo : undefined,
          risk: normalizeStoredRisk(entity.entity?.relationships?.resolution?.risk),
        },
      },
    },
    asset: {
      criticality,
    },
  };
};

export const fetchEntitiesByIds = async ({
  crudClient,
  entityIds,
  logger,
  errorContext,
  onError,
  strict = false,
}: FetchEntitiesByIdsParams): Promise<Map<string, RiskScoreModifierEntity>> => {
  const entityMap = new Map<string, RiskScoreModifierEntity>();

  if (entityIds.length === 0) {
    return entityMap;
  }

  try {
    // One request per chunk keeps `size` within `index.max_result_window`. `entity.id` is unique in
    // the index, so a chunk's matches always fit in one response and no cursor is needed.
    const uniqueIds = [...new Set(entityIds)];
    for (let start = 0; start < uniqueIds.length; start += MAX_ENTITY_SEARCH_PAGE_SIZE) {
      const chunk = uniqueIds.slice(start, start + MAX_ENTITY_SEARCH_PAGE_SIZE);
      const { entities: batch } = await crudClient.listEntities({
        filter: { terms: { 'entity.id': chunk } },
        size: chunk.length,
        source: [
          'entity.id',
          'entity.attributes.watchlists',
          'entity.relationships.resolution.resolved_to',
          'asset.criticality',
        ],
      });
      for (const entity of batch) {
        const normalizedEntity = normalizeModifierEntity(entity);
        if (normalizedEntity?.entity?.id) {
          entityMap.set(normalizedEntity.entity.id, normalizedEntity);
        }
      }
    }
  } catch (error) {
    // All-or-nothing: a partial map would apply modifiers to some entities only.
    entityMap.clear();
    onError?.();
    logger.warn(`${errorContext}: ${error}`);
    if (strict) {
      throw error;
    }
  }

  return entityMap;
};
