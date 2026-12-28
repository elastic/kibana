/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Comparators } from '@elastic/eui';
import type { Criteria, EuiBasicTableColumn } from '@elastic/eui';

/** The sort an `EuiBasicTable` reports to its `onChange`. */
export type TableSort<T> = NonNullable<Criteria<T>['sort']>;

/**
 * `items` sorted by `sort`, for an `EuiBasicTable` that shows them as given: by the column whose
 * field `sort` names, with the value its `sortable` computes if it has one. Every sortable column
 * needs a field, which names it.
 */
export const sortedTableItems = <T extends object>(
  items: readonly T[],
  columns: ReadonlyArray<EuiBasicTableColumn<T>>,
  sort: TableSort<T> | undefined
): T[] => {
  const column =
    sort && columns.find((candidate) => 'field' in candidate && candidate.field === sort.field);
  if (!sort || !column || !('field' in column)) {
    return [...items];
  }
  const direction = Comparators.default(sort.direction);
  return typeof column.sortable === 'function'
    ? [...items].sort(Comparators.value(column.sortable, direction))
    : [...items].sort(Comparators.property<T>(String(column.field), direction));
};
