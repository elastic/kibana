/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CONFIDENCE_RANK } from './confidence';
import type { KnownState, ServiceRow, TeamRow } from './ownership_model';

/**
 * Sorting for the Teams and Services lists. It runs in the browser on the rows already loaded.
 * Ties go by name, ascending, so the order is stable; a row with no value for the column goes last
 * whichever way it is sorted.
 */

export type SortDirection = 'asc' | 'desc';
export interface SortSpec<F extends string = string> {
  field: F;
  direction: SortDirection;
}

/** A row's value for a column; undefined means empty. */
type SortKey<R> = (row: R) => string | number | undefined;

const STATE_RANK: Record<KnownState, number> = { confirmed: 0, known: 1, suggested: 2 };

const lower = (value: string | undefined) => (value ? value.toLocaleLowerCase() : undefined);

export const TEAM_SORT_KEYS = {
  name: (row: TeamRow) => lower(row.name),
  state: (row: TeamRow) => STATE_RANK[row.state],
  serviceCount: (row: TeamRow) => row.serviceCount,
  // Ascending is High first.
  confidence: (row: TeamRow) => CONFIDENCE_RANK[row.confidence.level],
  // Nothing to review is empty, so it goes last both ways.
  toReview: (row: TeamRow) => (row.toReview > 0 ? row.toReview : undefined),
} satisfies Record<string, SortKey<TeamRow>>;

export const SERVICE_SORT_KEYS = {
  name: (row: ServiceRow) => lower(row.name),
  state: (row: ServiceRow) => STATE_RANK[row.state],
  owner: (row: ServiceRow) => lower(row.owner?.name),
  // Ascending is High first.
  confidence: (row: ServiceRow) => CONFIDENCE_RANK[row.confidence.level],
  // Ascending is the most recent first.
  signals: (row: ServiceRow) => (row.seenAt ? -Date.parse(row.seenAt) : undefined),
  toReview: (row: ServiceRow) => (row.toReview > 0 ? row.toReview : undefined),
  // Ascending is has telemetry first (most signals first); none is empty, so it goes last.
  telemetry: (row: ServiceRow) => (row.telemetry.length > 0 ? -row.telemetry.length : undefined),
} satisfies Record<string, SortKey<ServiceRow>>;

export type TeamSortField = keyof typeof TEAM_SORT_KEYS;
export type ServiceSortField = keyof typeof SERVICE_SORT_KEYS;

export const DEFAULT_SORT = { field: 'name', direction: 'asc' } as const;

/** Discovered teams, until a sort is chosen: the most services first. */
export const DISCOVERED_SORT = { field: 'serviceCount', direction: 'desc' } as const;

const compare = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));

export const sortRows = <R extends { name: string }>(
  rows: readonly R[],
  sort: SortSpec,
  keys: Record<string, SortKey<R>>
): R[] => {
  const key = keys[sort.field] ?? keys.name;
  const sign = sort.direction === 'desc' ? -1 : 1;
  const byName = (a: R, b: R) =>
    a.name.toLocaleLowerCase().localeCompare(b.name.toLocaleLowerCase());
  return [...rows].sort((a, b) => {
    const left = key(a);
    const right = key(b);
    if (left === undefined || right === undefined) {
      if (left !== right) {
        return left === undefined ? 1 : -1;
      }
      return byName(a, b);
    }
    return sign * compare(left, right) || byName(a, b);
  });
};

/** `services:desc` → { field: 'services', direction: 'desc' }, if the field is one of `allowed`. */
export const parseSort = <F extends string>(
  value: string | null | undefined,
  allowed: readonly F[]
): SortSpec<F> | undefined => {
  const [field, direction] = (value ?? '').split(':');
  return allowed.includes(field as F) && (direction === 'asc' || direction === 'desc')
    ? { field: field as F, direction }
    : undefined;
};

export const formatSort = ({ field, direction }: SortSpec): string => `${field}:${direction}`;

const STORAGE_PREFIX = 'nightshift.ownership.sort.';

export const readStoredSort = <F extends string>(
  list: string,
  allowed: readonly F[]
): SortSpec<F> | undefined => {
  try {
    return parseSort(window.localStorage.getItem(STORAGE_PREFIX + list), allowed);
  } catch {
    return undefined;
  }
};

export const storeSort = (list: string, sort: SortSpec) => {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + list, formatSort(sort));
  } catch {
    // Not remembered; the URL still carries it.
  }
};
