/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Comparators } from '@elastic/eui';
import type { Criteria, EuiBasicTableColumn } from '@elastic/eui';

/** The sort an `EuiInMemoryTable` reports to its `onTableChange`. */
export type TableSort<T> = NonNullable<Criteria<T>['sort']>;

/**
 * `items` in the order an `EuiInMemoryTable` of `columns` shows them when sorted by `sort`: by the
 * column whose field or name `sort` gives, with the value its `sortable` computes if it has one.
 */
export const sortedTableItems = <T extends object>(
  items: readonly T[],
  columns: ReadonlyArray<EuiBasicTableColumn<T>>,
  sort: TableSort<T> | undefined
): T[] => {
  const column =
    sort &&
    columns.find(
      (candidate) =>
        ('field' in candidate && candidate.field === sort.field) || candidate.name === sort.field
    );
  if (!sort || !column) {
    return [...items];
  }
  const direction = Comparators.default(sort.direction);
  if ('sortable' in column && typeof column.sortable === 'function') {
    return [...items].sort(Comparators.value(column.sortable, direction));
  }
  return 'field' in column
    ? [...items].sort(Comparators.property<T>(String(column.field), direction))
    : [...items];
};
