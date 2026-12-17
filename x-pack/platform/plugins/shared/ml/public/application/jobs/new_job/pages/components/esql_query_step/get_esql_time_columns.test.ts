/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEsqlTimeColumns } from './get_esql_time_columns';

const sourceColumns = [
  { name: 'timestamp', type: 'date' },
  { name: '@timestamp', type: 'date' },
  { name: 'bytes', type: 'long' },
];

describe('getEsqlTimeColumns', () => {
  it('only offers date columns that keep the name of a source date field', () => {
    expect(
      getEsqlTimeColumns(
        [
          { name: 'doc_count', type: 'long' },
          { name: 'bucket', type: 'date' },
        ],
        sourceColumns
      )
    ).toEqual({
      timeFields: [],
      sourceDateFields: ['@timestamp', 'timestamp'],
      renamedTimeColumns: ['bucket'],
    });
  });

  it('offers a BUCKET column named after its source field', () => {
    expect(
      getEsqlTimeColumns(
        [
          { name: 'doc_count', type: 'long' },
          { name: '@timestamp', type: 'date' },
        ],
        sourceColumns
      )
    ).toEqual({
      timeFields: ['@timestamp'],
      sourceDateFields: ['@timestamp', 'timestamp'],
      renamedTimeColumns: [],
    });
  });

  it('offers the source date fields of a query that returns raw rows', () => {
    expect(getEsqlTimeColumns(sourceColumns, sourceColumns).timeFields).toEqual([
      '@timestamp',
      'timestamp',
    ]);
  });

  it('does not offer a source field that is not a date in the output', () => {
    expect(
      getEsqlTimeColumns([{ name: 'timestamp', type: 'keyword' }], sourceColumns).timeFields
    ).toEqual([]);
  });
});
