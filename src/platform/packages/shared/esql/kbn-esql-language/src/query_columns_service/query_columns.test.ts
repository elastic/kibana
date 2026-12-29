/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Parser } from '@elastic/esql';
import type { ESQLFieldWithMetadata } from '@kbn/esql-types';
import { QueryColumns, type ColumnsAfterCommandMemo } from '.';

const mockGetColumnsFor = (columnsByQuery: Record<string, ESQLFieldWithMetadata[]>) =>
  jest.fn(async (ctx?: { query: string }) => columnsByQuery[ctx?.query ?? ''] ?? []);

describe('QueryColumns', () => {
  it('does not serve cached source columns when invalidateColumnsCache is set', async () => {
    const query = 'FROM invalidate-cache-index | KEEP field';
    const { root } = Parser.parse(query);

    const firstCaller = mockGetColumnsFor({
      'FROM invalidate-cache-index': [{ name: 'field', type: 'keyword', userDefined: false }],
    });
    await new QueryColumns(root, query, { getColumnsFor: firstCaller }).asMap();

    const secondCaller = mockGetColumnsFor({
      'FROM invalidate-cache-index': [{ name: 'field', type: 'long', userDefined: false }],
    });
    const columns = await new QueryColumns(
      root,
      query,
      { getColumnsFor: secondCaller },
      { invalidateColumnsCache: true }
    ).asMap();

    expect(columns.get('field')?.type).toBe('long');
    expect(secondCaller).toHaveBeenCalledTimes(1);
  });

  it('computes the columns once when byType and asMap are both called', async () => {
    const query = 'FROM single-fetch-index | KEEP host';
    const { root } = Parser.parse(query);
    const getColumnsFor = mockGetColumnsFor({
      'FROM single-fetch-index': [{ name: 'host', type: 'keyword', userDefined: false }],
    });

    const queryColumns = new QueryColumns(
      root,
      query,
      { getColumnsFor },
      { invalidateColumnsCache: true }
    );
    await Promise.all([queryColumns.byType('keyword'), queryColumns.asMap()]);

    expect(getColumnsFor).toHaveBeenCalledTimes(1);
  });

  it('reuses the columns another instance computed for the same commands', async () => {
    const query = 'FROM memo-index | EVAL size = bytes * 2 | KEEP host, size';
    const { root } = Parser.parse(query);
    const getColumnsFor = mockGetColumnsFor({
      'FROM memo-index': [
        { name: 'host', type: 'keyword', userDefined: false },
        { name: 'bytes', type: 'long', userDefined: false },
      ],
    });
    const options = {
      invalidateColumnsCache: true,
      columnsAfterCommandMemo: new WeakMap() as ColumnsAfterCommandMemo,
    };

    await new QueryColumns(
      { ...root, commands: root.commands.slice(0, 2) },
      query,
      { getColumnsFor },
      options
    ).asMap();
    const columns = await new QueryColumns(root, query, { getColumnsFor }, options).asMap();

    expect([...columns.keys()]).toEqual(['host', 'size']);
    expect(getColumnsFor).toHaveBeenCalledTimes(1);
  });
});
