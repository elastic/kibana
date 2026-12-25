/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getSortFromQuery, upsertSortInQuery } from './upsert_sort';

describe('upsertSortInQuery', () => {
  it('adds a SORT at the end', () => {
    expect(upsertSortInQuery('FROM logs | KEEP a, b', [['a', 'asc']])).toBe(
      'FROM logs\n| KEEP a, b\n| SORT `a` ASC'
    );
  });

  it('sorts by several fields and escapes them', () => {
    expect(
      upsertSortInQuery('FROM logs', [
        ['host.name', 'desc'],
        ['we`ird', 'asc'],
      ])
    ).toBe('FROM logs\n| SORT `host.name` DESC, `we``ird` ASC');
  });

  it('puts the SORT before a trailing LIMIT', () => {
    expect(upsertSortInQuery('FROM logs | LIMIT 100', [['a', 'desc']])).toBe(
      'FROM logs\n| SORT `a` DESC\n| LIMIT 100'
    );
  });

  it('replaces the SORT that decides the order', () => {
    expect(upsertSortInQuery('FROM logs\n| SORT a DESC\n| LIMIT 10', [['b', 'asc']])).toBe(
      'FROM logs\n| SORT `b` ASC\n| LIMIT 10'
    );
  });

  it('removes the sort when there is nothing to sort by', () => {
    expect(upsertSortInQuery('FROM logs | SORT a | LIMIT 5', [])).toBe('FROM logs\n| LIMIT 5');
    expect(upsertSortInQuery('FROM logs | LIMIT 5', [])).toBe('FROM logs\n| LIMIT 5');
  });

  it('keeps a SORT in the middle of the query', () => {
    expect(upsertSortInQuery('FROM logs | SORT a | KEEP a', [['b', 'asc']])).toBe(
      'FROM logs\n| SORT a\n| KEEP a\n| SORT `b` ASC'
    );
  });
});

describe('getSortFromQuery', () => {
  it('reads the sort of the query', () => {
    expect(getSortFromQuery('FROM logs | SORT `host.name` DESC, b, c.d ASC | LIMIT 10')).toEqual([
      ['host.name', 'desc'],
      ['b', 'asc'],
      ['c.d', 'asc'],
    ]);
  });

  it('returns nothing when the query is not sorted at the end', () => {
    expect(getSortFromQuery('FROM logs | SORT a | KEEP a')).toEqual([]);
    expect(getSortFromQuery('FROM logs')).toEqual([]);
  });

  it('returns nothing when the sort is not made of plain columns', () => {
    expect(getSortFromQuery('FROM logs | SORT LENGTH(a) DESC')).toEqual([]);
  });
});
