/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildCheckQueries, buildSafeQuery, getSourceIndexPatterns } from './safe_query';

const SOURCE = 'FROM remote:metrics-a-*, metrics-b';

describe('buildSafeQuery', () => {
  it('prefixes the source and appends a missing LIMIT', () => {
    expect(
      buildSafeQuery(SOURCE, 'WHERE @timestamp > NOW() - 15 minutes | STATS value = AVG(x) BY h')
    ).toBe(
      'SET unmapped_fields = "NULLIFY"; FROM remote:metrics-a-*, metrics-b\n| WHERE @timestamp > NOW() - 15 minutes\n| STATS value = AVG(x) BY h\n| LIMIT 200'
    );
  });

  it.each([
    ['no time bound first', 'STATS value = AVG(x) | LIMIT 1'],
    ['a window over 7 days', 'WHERE @timestamp > NOW() - 8 days | STATS value = AVG(x) | LIMIT 1'],
    ['no STATS', 'WHERE @timestamp > NOW() - 1 hour | LIMIT 1'],
    [
      'a LIMIT over the cap',
      'WHERE @timestamp > NOW() - 1 hour | STATS v = AVG(x) BY h | LIMIT 500',
    ],
  ])('rejects %s', (_, pipeline) => {
    expect(() => buildSafeQuery(SOURCE, pipeline)).toThrow();
  });

  it('applies a tighter window when asked', () => {
    expect(() =>
      buildSafeQuery(SOURCE, 'WHERE @timestamp > NOW() - 2 hours | STATS value = AVG(x)', {
        maxWindowHours: 1,
      })
    ).toThrow('60 minutes');
  });
});

describe('buildCheckQueries', () => {
  it('keeps the check free of a time range and bounds the runnable copy', () => {
    const { check, runnable } = buildCheckQueries(
      SOURCE,
      'WHERE h IS NOT NULL | STATS value = AVG(x) BY h',
      5
    );
    expect(check).not.toMatch(/@timestamp|NOW\(\)|LIMIT/);
    expect(runnable).toContain('| WHERE @timestamp > NOW() - 5 minutes\n| WHERE h IS NOT NULL');
    expect(runnable).toMatch(/\| LIMIT 200$/);
  });

  it('rejects a check query that sets its own time range', () => {
    expect(() =>
      buildCheckQueries(SOURCE, 'WHERE @timestamp > NOW() - 5 minutes | STATS value = AVG(x)', 5)
    ).toThrow('Leave the time range out');
  });
});

describe('getSourceIndexPatterns', () => {
  it('returns every FROM pattern, remote prefix included', () => {
    expect(getSourceIndexPatterns(SOURCE)).toEqual(['remote:metrics-a-*', 'metrics-b']);
  });
});
