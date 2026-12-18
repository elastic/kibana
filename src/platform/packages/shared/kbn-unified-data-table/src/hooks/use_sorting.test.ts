/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import type { DataTableRecord } from '@kbn/discover-utils';
import { StaticLookupFormat } from '@kbn/field-formats-plugin/common';
import { fieldFormatsMock as fieldFormats } from '@kbn/field-formats-plugin/common/mocks';
import { useSorting } from './use_sorting';

const toRows = (column: string, values: unknown[]): DataTableRecord[] =>
  values.map((value, index) => ({
    id: String(index),
    raw: {},
    flattened: { [column]: value },
  }));

const getDefaultInstance = jest.mocked(fieldFormats.getDefaultInstance);

const esqlSource = createMockEsqlSource([
  { name: 'bytes', type: 'number', esType: 'long', source: 'index' },
  { name: 'status', type: 'string', esType: 'keyword', source: 'esql-result' },
]);

const renderSorting = ({ rows, column }: { rows: DataTableRecord[]; column: string }) =>
  renderHook(() =>
    useSorting({
      rows,
      visibleColumns: [column],
      dataSource: esqlSource,
      sort: [[column, 'asc']],
      fieldFormats,
      isSortEnabled: true,
      isInMemorySortEnabled: true,
      isSummaryOnlyColumn: false,
      onSort: undefined,
    })
  ).result.current;

const sortedValues = (column: string, rows: DataTableRecord[] | undefined) =>
  rows?.map(({ flattened }) => flattened[column]);

describe('useSorting', () => {
  beforeEach(() => {
    getDefaultInstance.mockClear();
  });

  it('sorts an ES|QL column by the type of the source column', () => {
    const rows = toRows('bytes', [10, 9, 100]);

    const { sortedRows } = renderSorting({ rows, column: 'bytes' });

    expect(sortedValues('bytes', sortedRows)).toEqual([9, 10, 100]);
  });

  it('compares the text given by the formatter of the source', () => {
    getDefaultInstance.mockReturnValueOnce(
      new StaticLookupFormat({
        lookupEntries: [
          { key: 'a', value: 'zebra' },
          { key: 'b', value: 'apple' },
        ],
      })
    );
    const rows = toRows('status', ['a', 'b']);

    const { sortedRows } = renderSorting({ rows, column: 'status' });

    expect(sortedValues('status', sortedRows)).toEqual(['b', 'a']);
    expect(getDefaultInstance).toHaveBeenCalledWith('string', ['keyword']);
  });

  it('keeps the order of the rows for a column the source does not have', () => {
    const rows = toRows('unknown', ['b', 'a']);

    const { sortedRows } = renderSorting({ rows, column: 'unknown' });

    expect(sortedValues('unknown', sortedRows)).toEqual(['b', 'a']);
    expect(getDefaultInstance).not.toHaveBeenCalled();
  });
});
