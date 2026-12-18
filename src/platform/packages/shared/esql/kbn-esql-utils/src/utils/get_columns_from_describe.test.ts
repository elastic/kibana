/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getColumnsFromDescribeResponse } from './get_columns_from_describe';

const columns = [
  'name',
  'type',
  'role',
  'field',
  'origin',
  'unit',
  'original_types',
  'suggested_cast',
].map((name) => ({ name, type: 'keyword' }));

describe('getColumnsFromDescribeResponse', () => {
  it('reads one column per row, with the rest of the row as its metadata', () => {
    expect(
      getColumnsFromDescribeResponse({
        columns,
        values: [
          ['@timestamp', 'date', 'time', '@timestamp', 'mapped', null, null, null],
          ['avg_bytes', 'double', null, null, 'computed', 'By', null, null],
        ],
      })
    ).toEqual([
      {
        name: '@timestamp',
        type: 'date',
        _meta: { role: 'time', field: '@timestamp', origin: 'mapped' },
      },
      { name: 'avg_bytes', type: 'double', _meta: { origin: 'computed', unit: 'By' } },
    ]);
  });

  it('returns the original types as a list, whether there is one or several', () => {
    const [conflict, unsupported] = getColumnsFromDescribeResponse({
      columns,
      values: [
        [
          'agent.id',
          'unsupported',
          'mixed',
          'agent.id',
          'mapped',
          null,
          ['keyword', 'text'],
          'keyword',
        ],
        ['ip_range', 'unsupported', 'other', 'ip_range', 'mapped', null, 'ip_range', null],
      ],
    });

    expect(conflict).toMatchObject({
      original_types: ['keyword', 'text'],
      suggested_cast: 'keyword',
    });
    expect(unsupported.original_types).toEqual(['ip_range']);
    expect(unsupported).not.toHaveProperty('suggested_cast');
  });

  it('leaves the metadata out of a column that has none', () => {
    expect(
      getColumnsFromDescribeResponse({
        columns: [
          { name: 'name', type: 'keyword' },
          { name: 'type', type: 'keyword' },
          { name: 'role', type: 'keyword' },
        ],
        values: [['a', 'integer', null]],
      })
    ).toEqual([{ name: 'a', type: 'integer' }]);
  });
});
