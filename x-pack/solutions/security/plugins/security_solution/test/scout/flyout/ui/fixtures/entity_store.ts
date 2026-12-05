/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashEuid } from '@kbn/entity-store/common/domain/euid';
import type { EsClient } from '@kbn/scout-security';

/**
 * Every store-backed spec installs the same engines. `installEntityStoreV2` returns early when the
 * store is already running in the space, so a spec that installed fewer types first would leave the
 * next spec of the same worker without its engine.
 */
export const ENTITY_STORE_TYPES = ['host', 'user', 'service', 'generic'];

export interface StoreRisk {
  score: number;
  level: 'Low' | 'Moderate' | 'High' | 'Critical';
}

export type StoreEntity =
  | { type: 'host'; name: string; risk?: StoreRisk }
  | { type: 'user'; name: string; hostId: string; risk?: StoreRisk }
  | { type: 'service'; name: string; risk?: StoreRisk }
  | {
      type: 'generic';
      name: string;
      entityType: string;
      subType: string;
      labels?: Record<string, string>;
    };

/** The store's `entity.id` of a host, user or service, e.g. `host:<name>`. */
export const getStoreEntityId = (entity: StoreEntity) => `${entity.type}:${entity.name}`;

const getIdentityFields = (entity: StoreEntity) => {
  switch (entity.type) {
    case 'host':
      return { host: { name: entity.name } };
    case 'user':
      return { user: { name: entity.name }, host: { id: entity.hostId } };
    case 'service':
      return { service: { name: entity.name } };
    case 'generic':
      return entity.labels ? { labels: entity.labels } : {};
  }
};

/**
 * Indexes one record in the space's latest entities index. Unlike
 * `apiServices.entityAnalytics.indexEntityStoreEntry`, the document `_id` is the hashed entity id,
 * as the store writes it: the flyouts' asset criticality edit updates the record by that `_id`.
 */
export const indexStoreEntity = async (
  esClient: EsClient,
  spaceId: string,
  entity: StoreEntity
) => {
  const entityId = getStoreEntityId(entity);
  const now = new Date().toISOString();
  const risk =
    entity.type !== 'generic' && entity.risk
      ? {
          risk: {
            calculated_score: entity.risk.score,
            calculated_score_norm: entity.risk.score,
            calculated_level: entity.risk.level,
          },
        }
      : {};
  const genericFields =
    entity.type === 'generic' ? { type: entity.entityType, sub_type: entity.subType } : {};

  await esClient.index({
    index: `entities-latest-${spaceId}`,
    id: hashEuid(entityId),
    refresh: true,
    document: {
      '@timestamp': now,
      entity: {
        id: entityId,
        name: entity.name,
        ...(entity.type === 'user' ? { namespace: 'local' } : {}),
        ...genericFields,
        ...risk,
        lifecycle: { first_seen: now, last_seen: now },
        EngineMetadata: { Type: entity.type },
      },
      ...getIdentityFields(entity),
    },
  });
  return entityId;
};

/** The asset criticality saved on a store record, or `undefined` when none is. */
export const getStoreEntityCriticality = async (
  esClient: EsClient,
  spaceId: string,
  entityId: string
): Promise<string | undefined> => {
  const { _source: source } = await esClient.get<{ asset?: { criticality?: string | null } }>({
    index: `entities-latest-${spaceId}`,
    id: hashEuid(entityId),
  });
  return source?.asset?.criticality ?? undefined;
};
