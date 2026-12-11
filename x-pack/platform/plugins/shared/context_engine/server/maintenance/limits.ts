/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_MAINTENANCE_REASON_LENGTH,
  type MaintenanceChange,
  type MaintenanceHeldBack,
} from '../../common/step_types/gather_maintenance';

/** The removals `percent` of `count` items allows, and at least `min`. */
export const removalLimitOf = (count: number, percent: number, min: number): number =>
  Math.max(min, Math.floor((count * percent) / 100));

/** The items the model's changes remove: those absorbed by a merge, and the losers of conflicts. */
export const modelRemovalsOf = (changes: readonly MaintenanceChange[]): number =>
  changes.filter(({ change }) => change === 'superseded').length;

/** The changes with each reason cut to the length a step may list. */
export const withListedReasons = (changes: readonly MaintenanceChange[]): MaintenanceChange[] =>
  changes.map((change) => ({
    ...change,
    reason: change.reason.slice(0, MAX_MAINTENANCE_REASON_LENGTH),
  }));

/** The held-back groups listing at most `max` changes across all of them; each keeps its count. */
export const listHeldBack = (
  groups: readonly MaintenanceHeldBack[],
  max: number
): MaintenanceHeldBack[] => {
  let left = max;
  return groups.map((group) => {
    const changes = group.changes.slice(0, left);
    left -= changes.length;
    return { ...group, changes };
  });
};
