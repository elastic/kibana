/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IStorageWrapper } from '@kbn/kibana-utils-plugin/public';

type SavedSort = Array<Record<string, { order: 'asc' | 'desc' }>>;

/** Reads the `sort` from the alerts table configuration saved under `id`, if there is a valid one. */
export const readSavedSort = (
  storage: IStorageWrapper | undefined,
  id: string
): SavedSort | undefined => {
  try {
    const raw = storage?.get(id);
    if (typeof raw !== 'string') return undefined;
    const { sort } = JSON.parse(raw) as { sort?: unknown };
    return Array.isArray(sort) && sort.length > 0 ? (sort as SavedSort) : undefined;
  } catch {
    return undefined;
  }
};
