/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const NAMESPACE_PRIORITY = ['active_directory', 'okta', 'entra_id'] as const;

export interface TargetSelectionEntity {
  entityId: string;
  namespace: string;
  /**
   * Whether `entityId` equals the id the entity definition computes from the entity's own stored
   * fields today. Unset when unknown, which is treated as not current.
   */
  isCurrentId?: boolean;
}

const byEntityId = (a: TargetSelectionEntity, b: TargetSelectionEntity): number =>
  a.entityId.localeCompare(b.entityId);

/** Entities whose id is still current, or all of them when none is (nothing to prefer). */
const preferCurrentId = <T extends TargetSelectionEntity>(candidates: T[]): T[] => {
  const current = candidates.filter((entity) => entity.isCurrentId === true);
  return current.length > 0 ? current : candidates;
};

/**
 * Target selection: prefer entities from identity provider namespaces (in priority order). Within
 * that namespace prefer entities whose id is still current, so a stale id left behind by a ranking
 * change does not win, then alphabetical entity.id as the tiebreaker.
 */
export const selectTarget = <T extends TargetSelectionEntity>(entities: T[]): T => {
  for (const namespace of NAMESPACE_PRIORITY) {
    const candidates = entities.filter((entity) => entity.namespace === namespace);
    if (candidates.length > 0) {
      return [...preferCurrentId(candidates)].sort(byEntityId)[0];
    }
  }

  return [...entities].sort(byEntityId)[0];
};
