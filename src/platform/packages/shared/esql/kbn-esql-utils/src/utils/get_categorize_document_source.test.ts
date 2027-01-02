/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getCategorizeDocumentSource } from './get_categorize_document_source';

describe('getCategorizeDocumentSource', () => {
  const sourceFor = (prefix: string) =>
    getCategorizeDocumentSource(
      `${prefix} | STATS count = COUNT(*) BY Pattern = CATEGORIZE(message) | SORT count DESC`,
      '@timestamp'
    );

  it.each(['FROM logs', 'FROM logs | EVAL x = 1 | SAMPLE .1'])(
    'allows recounting without changing the unfiltered histogram for %s',
    (prefix) => {
      const source = sourceFor(prefix);
      expect(source).toBeDefined();
      expect(source?.filteredQuery).toBeUndefined();
    }
  );

  it.each([
    ['FROM logs | WHERE code == ?status | SAMPLE .1', 'FROM logs | WHERE code == ?status'],
    [
      'FROM logs | WHERE a == 1 | EVAL b = a + 1 | WHERE b > 1 | SORT b',
      'FROM logs | WHERE a == 1 | EVAL b = a + 1 | WHERE b > 1',
    ],
    [
      'FROM logs | KEEP message, code, host, @timestamp | DROP host | WHERE code == 404',
      'FROM logs | WHERE code == 404',
    ],
    [
      'SET approximation = TRUE; FROM logs | WHERE code == 404',
      'SET approximation = TRUE; FROM logs | WHERE code == 404',
    ],
    [
      'FROM logs | EVAL to_lower(level) | WHERE `to_lower(level)` == "error"',
      'FROM logs | EVAL to_lower(level) | WHERE `to_lower(level)` == "error"',
    ],
  ])('keeps the filters and dependencies of %s', (prefix, expected) => {
    expect(sourceFor(prefix)?.filteredQuery).toBe(expected);
  });

  it('runs only the header and source for the histogram when nothing is filtered', () => {
    const source = sourceFor(
      'SET approximation = TRUE; FROM logs | RENAME @timestamp AS event_time | SAMPLE .1'
    );

    expect(source?.filteredQuery).toBe('SET approximation = TRUE; FROM logs');
  });

  it.each([
    ['FROM logs | SAMPLE .1', 'FROM logs'],
    ['FROM logs | WHERE code == 404 | SAMPLE .1', 'FROM logs | WHERE code == 404'],
  ])('counts every document in the comparison source of %s', (prefix, expected) => {
    expect(sourceFor(prefix)?.comparisonSource).toBe(expected);
  });

  it('keeps a rename after the last filter only in the comparison source', () => {
    const source = sourceFor('FROM logs | WHERE code == 404 | RENAME raw AS message');

    expect(source?.filteredQuery).toBe('FROM logs | WHERE code == 404');
    expect(source?.comparisonSource).toBe('FROM logs | WHERE code == 404 | RENAME raw AS message');
  });

  it.each([
    'FROM logs | STATS c = COUNT(*) BY message | WHERE c > 1',
    'FROM logs | SAMPLE .1 | WHERE code == 404',
    'FROM logs | WHERE code == 404 | LIMIT 10',
    'FROM logs | WHERE code == 404 | EVAL @timestamp = NOW()',
    'FROM (FROM logs | LIMIT 10) | WHERE code == 404',
  ])('rejects an unsafe recount for %s', (prefix) => {
    expect(sourceFor(prefix)).toBeUndefined();
  });
});
