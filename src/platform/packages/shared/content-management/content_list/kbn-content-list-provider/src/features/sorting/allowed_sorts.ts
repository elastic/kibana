/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isSortingConfig, type ContentListFeatures } from '../types';
import {
  DEFAULT_INITIAL_SORT,
  DEFAULT_SORT_FIELDS,
  getSortFieldDirections,
  isSortDirection,
  type SortDirection,
  type SortingConfig,
  type SortState,
} from './types';

/**
 * The sort directions allowed for each sortable field, keyed by field.
 */
export type SortDirectionsByField = ReadonlyMap<string, ReadonlySet<SortDirection>>;

interface ResolvedSortOption extends SortState {
  label?: string;
  name?: string;
  description?: string;
  showDirection: boolean;
}

export interface AllowedSorts {
  readonly options: ReadonlyArray<ResolvedSortOption>;
  readonly isAllowed: (sort: SortState) => boolean;
  readonly defaultSort: SortState;
}

/**
 * Builds the `field:direction` key that identifies a sort.
 * Matches the `sort` URL param format.
 */
export const getSortKey = ({ field, direction }: SortState): string => `${field}:${direction}`;

/**
 * Parses a `field:direction` key, the inverse of {@link getSortKey}.
 * Only checks the shape. Use {@link isAllowedSort} to check the sort is allowed.
 */
export const parseSortKey = (key: string): SortState | undefined => {
  const [field, direction, extra] = key.split(':');
  if (extra !== undefined || !field || !isSortDirection(direction)) {
    return undefined;
  }
  return { field, direction };
};

const resolveSortOptions = (sorting: SortingConfig | undefined): ResolvedSortOption[] => {
  if (!sorting?.fields && sorting?.options) {
    return sorting.options.map((option) => ({ ...option, showDirection: true }));
  }

  const fields = sorting?.fields ?? DEFAULT_SORT_FIELDS;
  return fields.flatMap((sortField) => {
    const { field, name, ascLabel, descLabel, description } = sortField;
    const directions = getSortFieldDirections(sortField);
    const showDirection = directions.length > 1;
    return directions.map((direction) => ({
      field,
      direction,
      name,
      label: direction === 'asc' ? ascLabel : descLabel,
      description,
      showDirection,
    }));
  });
};

/** Resolves the list's sort options, allowed directions, and configured default. */
export const resolveAllowedSorts = (sorting: ContentListFeatures['sorting']): AllowedSorts => {
  const config = isSortingConfig(sorting) ? sorting : undefined;
  const options = sorting === false ? [] : resolveSortOptions(config);
  const directionsByField = toSortDirectionsByField(options);
  const isAllowed = (sort: SortState) => isAllowedSort(directionsByField, sort);
  const initialSort = config?.initialSort ?? DEFAULT_INITIAL_SORT;
  let defaultSort = initialSort;

  if (!isAllowed(initialSort)) {
    if (config?.initialSort && process.env.NODE_ENV !== 'production') {
      globalThis.console.warn('[ContentList] Ignoring an unregistered initialSort', initialSort);
    }
    const { field, direction } = options[0] ?? DEFAULT_INITIAL_SORT;
    defaultSort = { field, direction };
  }

  return { options, isAllowed, defaultSort };
};

/**
 * Groups sorts by field into the lookup used to validate untrusted sorts (URL, storage).
 *
 * @param sorts - The sorts to group.
 * @returns The directions allowed for each field.
 */
export const toSortDirectionsByField = (sorts: ReadonlyArray<SortState>): SortDirectionsByField => {
  const sortDirectionsByField = new Map<string, Set<SortDirection>>();
  for (const { field, direction } of sorts) {
    const directions = sortDirectionsByField.get(field) ?? new Set<SortDirection>();
    sortDirectionsByField.set(field, directions.add(direction));
  }
  return sortDirectionsByField;
};

/**
 * Whether the exact `(field, direction)` pair is allowed.
 *
 * @param sortDirectionsByField - The directions allowed for each field.
 * @param sort - The sort to check.
 */
export const isAllowedSort = (
  sortDirectionsByField: SortDirectionsByField,
  { field, direction }: SortState
): boolean => sortDirectionsByField.get(field)?.has(direction) ?? false;
