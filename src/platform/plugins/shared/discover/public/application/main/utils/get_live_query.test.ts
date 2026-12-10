/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getLiveQuery } from './get_live_query';

describe('getLiveQuery', () => {
  const submitted = { esql: 'FROM logs | LIMIT 10' };

  it('is the ES|QL edit that was not run yet, when there is one', () => {
    expect(getLiveQuery({ query: { esql: 'FROM logs | LIMIT 5' } }, submitted)).toEqual({
      esql: 'FROM logs | LIMIT 5',
    });
  });

  it('is the query that was run when there is no draft, or the draft is not ES|QL', () => {
    expect(getLiveQuery(undefined, submitted)).toBe(submitted);
    expect(getLiveQuery({}, submitted)).toBe(submitted);
    expect(getLiveQuery({ query: { query: 'a:1', language: 'kuery' } }, submitted)).toBe(submitted);
  });
});
