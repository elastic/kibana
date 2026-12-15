/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiBasicTableColumn } from '@elastic/eui';
import { sortedTableItems } from './sorted_table_items';

interface Row {
  name: string;
  views: number;
  score: number | null;
}

const ROWS: Row[] = [
  { name: 'a', views: 2, score: null },
  { name: 'b', views: 3, score: 1 },
  { name: 'c', views: 1, score: 5 },
];

const COLUMNS: Array<EuiBasicTableColumn<Row>> = [
  { field: 'views', name: 'Views', sortable: true },
  { name: 'Score', sortable: ({ score }: Row) => score ?? -1, render: ({ score }: Row) => score },
];

const names = (rows: Row[]) => rows.map(({ name }) => name);

describe('sortedTableItems', () => {
  it('sorts by the field of a column', () => {
    expect(names(sortedTableItems(ROWS, COLUMNS, { field: 'views', direction: 'desc' }))).toEqual([
      'b',
      'a',
      'c',
    ]);
  });

  it('sorts by the value a column computes, found by its name', () => {
    expect(
      names(sortedTableItems(ROWS, COLUMNS, { field: 'Score' as keyof Row, direction: 'asc' }))
    ).toEqual(['a', 'b', 'c']);
  });

  it('keeps the order without a sort, or with one on no column', () => {
    expect(names(sortedTableItems(ROWS, COLUMNS, undefined))).toEqual(['a', 'b', 'c']);
    expect(
      names(sortedTableItems(ROWS, COLUMNS, { field: '' as keyof Row, direction: 'asc' }))
    ).toEqual(['a', 'b', 'c']);
  });
});
