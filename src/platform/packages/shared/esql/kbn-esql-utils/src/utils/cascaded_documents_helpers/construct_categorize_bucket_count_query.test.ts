/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { constructCategorizeBucketCountQuery } from './construct_categorize_bucket_count_query';

const query = 'FROM logs | STATS total = COUNT(*) BY Pattern = CATEGORIZE(message)';
const params = {
  patternValue: '.*?Failed login.+?',
  timeField: '@timestamp',
  timeColumn: 'timestamp',
  interval: '30 minute',
};

const buildQuery = (esql: string = query, overrides: Partial<typeof params> = {}) =>
  constructCategorizeBucketCountQuery({ query: { esql }, ...params, ...overrides });

describe('constructCategorizeBucketCountQuery', () => {
  it('keeps the input pipeline, but replaces the aggregations and drops the commands after STATS', () => {
    const result = buildQuery(
      'FROM logs | WHERE service == ?service | EVAL log = message ' +
        '| STATS total = COUNT(*), errors = COUNT(*) WHERE status >= 500 BY Pattern = CATEGORIZE(log) ' +
        '| SORT total DESC | SAMPLE 0.5 | LIMIT 10'
    );

    expect(result?.esql).toBe(
      'FROM logs | WHERE service == ?service | EVAL log = message ' +
        '| STATS count = COUNT(*) BY Pattern = CATEGORIZE(log), timestamp = BUCKET(@timestamp, 30 minute) ' +
        '| WHERE Pattern == ".*?Failed login.+?"'
    );
  });

  it('keeps the CATEGORIZE options and field parameter and converts TS to FROM', () => {
    const result = buildQuery(
      'TS logs | STATS total = COUNT(*) BY Pattern = CATEGORIZE(??field, {"similarity_threshold": 80})'
    );

    expect(result?.esql).toContain('FROM logs');
    expect(result?.esql).toContain('Pattern = CATEGORIZE(??field, {"similarity_threshold": 80})');
  });

  it('quotes an unnamed pattern column, bucket identifiers and the pattern value', () => {
    const patternValue = String.raw`.*?"quoted"\path.+?`;
    const result = buildQuery('FROM logs | STATS COUNT(*) BY CATEGORIZE(message)', {
      patternValue,
      timeField: '@time`stamp',
      timeColumn: 'time`bucket',
    });

    expect(result?.esql).toBe(
      'FROM logs | STATS count = COUNT(*) BY `CATEGORIZE(message)` = CATEGORIZE(message), ' +
        '`time``bucket` = BUCKET(`@time``stamp`, 30 minute) ' +
        String.raw`| WHERE ${'`CATEGORIZE(message)`'} == ".*?\"quoted\"\\path.+?"`
    );
  });

  it.each([
    'FROM logs | SAMPLE 0.1 | STATS COUNT(*) BY Pattern = CATEGORIZE(message)',
    'FROM logs | STATS COUNT(*) BY message | STATS COUNT(*) BY Pattern = CATEGORIZE(message)',
    'FROM logs | STATS COUNT(*) BY Pattern = CATEGORIZE(TO_UPPER(message))',
    'FROM logs | STATS COUNT(*) BY Pattern = CATEGORIZE(message), host',
    'FROM logs | STATS COUNT(*) BY Pattern',
    'FROM logs | STATS COUNT(*) BY',
  ])('does not build a comparison query for %s', (esql) => {
    expect(buildQuery(esql)).toBeUndefined();
  });

  it.each(['count', 'timestamp'])('rejects a conflicting pattern column %s', (patternColumn) => {
    expect(
      buildQuery(`FROM logs | STATS COUNT(*) BY ${patternColumn} = CATEGORIZE(message)`)
    ).toBeUndefined();
  });

  it('rejects an invalid interval without substituting it into the query', () => {
    expect(buildQuery(query, { interval: '1 hour | LIMIT 1' })).toBeUndefined();
  });
});
