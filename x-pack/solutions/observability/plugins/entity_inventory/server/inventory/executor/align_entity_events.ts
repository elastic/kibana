/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_ID_COLUMN } from '../generator';
import type { PlanResult } from './types';

/**
 * Gives an event row the `entity.id` of the source row with the same Kubernetes uid, so the two
 * merge even when only one of them names the cluster.
 */
export const alignEntityEvents = (results: PlanResult[], uidColumn: string): PlanResult[] => {
  const idsByUid = new Map<string, string>();
  for (const { plan, rows } of results) {
    if (plan.entityEvents) {
      continue;
    }
    for (const row of rows) {
      const uid = row[uidColumn];
      const entityId = row[ENTITY_ID_COLUMN];
      if (typeof uid === 'string' && typeof entityId === 'string') {
        idsByUid.set(uid, entityId);
      }
    }
  }

  return results.map((result) => {
    if (!result.plan.entityEvents) {
      return result;
    }
    return {
      ...result,
      rows: result.rows.map((row) => {
        const uid = row[uidColumn];
        const entityId = typeof uid === 'string' ? idsByUid.get(uid) : undefined;
        return entityId === undefined ? row : { ...row, [ENTITY_ID_COLUMN]: entityId };
      }),
    };
  });
};
