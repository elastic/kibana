/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InventoryRow } from '@kbn/entity-inventory-plugin/common';
import { sortEntityRows } from './sort_entity_rows';

const ids = (rows: InventoryRow[]) => rows.map((row) => row.id);

describe('sortEntityRows', () => {
  const rows: InventoryRow[] = [
    { id: 'a', name: 'beta', count: 10, paused: true, ip: ['10.0.0.9', '10.0.0.1'] },
    { id: 'b', name: null, count: 2, paused: false, ip: null },
    { id: 'c', name: 'alpha', count: null, paused: null, ip: ['10.0.0.2'] },
    { id: 'd', name: 'Gamma', count: 100, paused: false, ip: [] },
  ];

  it('returns a copy in input order when there is no sort, without mutating the input', () => {
    const result = sortEntityRows(rows, []);

    expect(ids(result)).toEqual(['a', 'b', 'c', 'd']);
    expect(result).not.toBe(rows);
  });

  it('sorts strings case-insensitively in both directions with nulls last', () => {
    expect(ids(sortEntityRows(rows, [{ id: 'name', direction: 'asc' }]))).toEqual([
      'c',
      'a',
      'd',
      'b',
    ]);
    expect(ids(sortEntityRows(rows, [{ id: 'name', direction: 'desc' }]))).toEqual([
      'd',
      'a',
      'c',
      'b',
    ]);
  });

  it('sorts numbers numerically with nulls last', () => {
    expect(ids(sortEntityRows(rows, [{ id: 'count', direction: 'asc' }]))).toEqual([
      'b',
      'a',
      'd',
      'c',
    ]);
    expect(ids(sortEntityRows(rows, [{ id: 'count', direction: 'desc' }]))).toEqual([
      'd',
      'a',
      'b',
      'c',
    ]);
  });

  it('sorts booleans with false before true and nulls last', () => {
    expect(ids(sortEntityRows(rows, [{ id: 'paused', direction: 'asc' }]))).toEqual([
      'b',
      'd',
      'a',
      'c',
    ]);
    expect(ids(sortEntityRows(rows, [{ id: 'paused', direction: 'desc' }]))).toEqual([
      'a',
      'b',
      'd',
      'c',
    ]);
  });

  it('sorts multi-value cells by their first value, treating empty arrays as null', () => {
    expect(ids(sortEntityRows(rows, [{ id: 'ip', direction: 'asc' }]))).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
  });

  it('keeps input order for ties in a descending sort', () => {
    const tied: InventoryRow[] = [
      { id: '1', count: 2 },
      { id: '2', count: 10 },
      { id: '3', count: 2 },
      { id: '4', count: 0 },
      { id: '5', count: 2 },
    ];

    expect(ids(sortEntityRows(tied, [{ id: 'count', direction: 'desc' }]))).toEqual([
      '2',
      '1',
      '3',
      '5',
      '4',
    ]);
  });

  it('breaks ties with the next sorting column and keeps input order for full ties', () => {
    const tied: InventoryRow[] = [
      { id: '1', group: 'x', name: 'b' },
      { id: '2', group: 'y', name: 'a' },
      { id: '3', group: 'x', name: 'a' },
      { id: '4', group: 'x', name: 'a' },
    ];

    expect(
      ids(
        sortEntityRows(tied, [
          { id: 'group', direction: 'asc' },
          { id: 'name', direction: 'asc' },
        ])
      )
    ).toEqual(['3', '4', '1', '2']);
  });
});
