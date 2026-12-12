/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getESQLWithSafeLimit } from './get_esql_with_safe_limit';

const LIMIT = 10000;

describe('getESQLWithSafeLimit()', () => {
  it('should not add the limit', () => {
    expect(getESQLWithSafeLimit('show info', LIMIT)).toBe('show info');
    expect(getESQLWithSafeLimit('row t = 5', LIMIT)).toBe('row t = 5');
  });

  it('should add the limit', () => {
    expect(getESQLWithSafeLimit('from logs', LIMIT)).toBe('from logs \n| LIMIT 10000');
    expect(getESQLWithSafeLimit('FROM logs* | LIMIT 5', LIMIT)).toBe(
      'FROM logs* \n| LIMIT 10000 | LIMIT 5'
    );
    expect(getESQLWithSafeLimit('FROM logs* | SORT @timestamp | LIMIT 5', LIMIT)).toBe(
      'FROM logs* | SORT @timestamp \n| LIMIT 10000 | LIMIT 5'
    );
    expect(getESQLWithSafeLimit('from logs* | STATS MIN(a) BY b', LIMIT)).toBe(
      'from logs* \n| LIMIT 10000 | STATS MIN(a) BY b'
    );

    expect(getESQLWithSafeLimit('from logs* | STATS MIN(a) BY b | SORT b', LIMIT)).toBe(
      'from logs* \n| LIMIT 10000 | STATS MIN(a) BY b | SORT b'
    );

    expect(getESQLWithSafeLimit('from logs* // | STATS MIN(a) BY b', LIMIT)).toBe(
      'from logs* \n| LIMIT 10000 // | STATS MIN(a) BY b'
    );

    expect(getESQLWithSafeLimit('EQL logs "any where true" | KEEP a', LIMIT)).toBe(
      'EQL logs "any where true" \n| LIMIT 10000 | KEEP a'
    );
  });

  it('adds the limit to the main source when a LET repeats its text', () => {
    expect(
      getESQLWithSafeLimit(
        'LET selected = (FROM logs* | WHERE bytes > 0); FROM logs* | STATS count()',
        LIMIT
      )
    ).toBe(
      'LET selected = (FROM logs* | WHERE bytes > 0); FROM logs* \n| LIMIT 10000 | STATS count()'
    );
  });

  it('adds the limit after the main SORT when a LET repeats the source and SORT', () => {
    expect(
      getESQLWithSafeLimit(
        'LET selected = (FROM logs* | SORT @timestamp | LIMIT 5); FROM logs* | SORT @timestamp | STATS count()',
        LIMIT
      )
    ).toBe(
      'LET selected = (FROM logs* | SORT @timestamp | LIMIT 5); FROM logs* | SORT @timestamp \n| LIMIT 10000 | STATS count()'
    );
  });

  it('preserves dollar sequences in the source command', () => {
    expect(getESQLWithSafeLimit('FROM (ROW value = "$& $$")', LIMIT)).toBe(
      'FROM (ROW value = "$& $$") \n| LIMIT 10000'
    );
  });
});
