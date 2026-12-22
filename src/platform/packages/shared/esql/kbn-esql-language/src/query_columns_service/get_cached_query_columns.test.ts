/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { QueryColumns } from '.';
import { getCachedQueryColumns } from './get_cached_query_columns';

describe('getCachedQueryColumns', () => {
  beforeAll(() => {
    QueryColumns.setCache('FROM cached_logs', [
      { name: 'bytes', type: 'long', userDefined: false },
      { name: 'host', type: 'keyword', userDefined: false },
    ]);
  });

  it('works out the columns after each command from the cached fields of the source', async () => {
    expect(await getCachedQueryColumns('FROM cached_logs')).toEqual(['bytes', 'host']);
    expect(await getCachedQueryColumns('FROM cached_logs | EVAL kb = bytes / 1024')).toEqual(
      expect.arrayContaining(['bytes', 'host', 'kb'])
    );
    expect(
      await getCachedQueryColumns('FROM cached_logs | STATS total = SUM(bytes) BY host')
    ).toEqual(expect.arrayContaining(['total', 'host']));
  });

  it('is undefined when the fields of the source are not cached', async () => {
    expect(await getCachedQueryColumns('FROM other_logs | KEEP host')).toBeUndefined();
  });

  it('is undefined when the query needs an enrich policy, which is not cached', async () => {
    expect(await getCachedQueryColumns('FROM cached_logs | ENRICH my_policy')).toBeUndefined();
  });
});
