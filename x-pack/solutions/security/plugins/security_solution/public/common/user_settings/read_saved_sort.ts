/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IStorageWrapper } from '@kbn/kibana-utils-plugin/public';

type SavedSort = Array<Record<string, { order: 'asc' | 'desc' }>>;

const isSortOrder = (value: unknown): value is { order: 'asc' | 'desc' } =>
  typeof value === 'object' &&
  value !== null &&
  ['asc', 'desc'].includes((value as { order?: string }).order ?? '');

/** Same shape the table accepts: a list of `{ [field]: { order } }`. */
const isSavedSort = (sort: unknown): sort is SavedSort =>
  Array.isArray(sort) &&
  // an empty list is a valid choice: the user removed the last sort
  sort.every(
    (entry) =>
      typeof entry === 'object' &&
      entry !== null &&
      !Array.isArray(entry) &&
      Object.values(entry).every(isSortOrder)
  );

/**
 * Reads the `sort` from the alerts table configuration saved under `id`, if there is a valid one.
 * Without a `storage` it reads `localStorage`, which is where the table keeps its configuration then.
 */
export const readSavedSort = (
  storage: IStorageWrapper | undefined,
  id: string
): SavedSort | undefined => {
  try {
    const raw = storage ? storage.get(id) : window.localStorage.getItem(id);
    if (typeof raw !== 'string') return undefined;
    const { sort } = JSON.parse(raw) as { sort?: unknown };
    return isSavedSort(sort) ? sort : undefined;
  } catch {
    return undefined;
  }
};
