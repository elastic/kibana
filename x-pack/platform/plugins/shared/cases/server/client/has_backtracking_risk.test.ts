/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasBacktrackingRisk } from './has_backtracking_risk';

describe('hasBacktrackingRisk', () => {
  it.each([
    '^(a+)+$',
    '(a*)*',
    '(a+)*b',
    '^(\\d+\\.?)+$',
    '(x+x+)+y',
    '((a+)b)+',
    '(?:a+){2,}',
    '(a|aa)+',
    '(a|a)*',
    '(foo|foobar)+',
    '(|a)+',
    '(?:(a)|(a))+',
    '(?:(a){1,2}|(a){1,2})+',
    '^(a+){2,100}$',
    '^(\\w+\\s?){1,20}$',
    '[^](a+)+$',
  ])('flags the pattern %s', (pattern) => {
    expect(hasBacktrackingRisk(pattern)).toBe(true);
  });

  it.each([
    '^E\\d{6}$',
    '^[A-Z]{2}-\\d{4}$',
    '^(?:foo|bar)+$',
    '^(\\d{1,3}\\.){3}\\d{1,3}$',
    '^[^:]*$',
    ':',
    '^(a|b)+$',
    '^(a?)?$',
    '^[a-z]+(\\-[a-z]{2,4})?$',
    '^[+*]+$',
    '^\\(a+\\)+$',
    '^(?<name>abc)+$',
    '^[\\]a+]+(x)+$',
    '(?:(a)|(b))+',
    '(?:(a){1,2}|(a){3,4})+',
    '^(a){2,100}$',
    '^[^](a)+$',
    '^(a+){1}$',
    '^\\d{1,9}(\\.\\d{1,9}){0,8}$',
  ])('does not flag the pattern %s', (pattern) => {
    expect(hasBacktrackingRisk(pattern)).toBe(false);
  });

  it('flags a safe pattern that has the same shape, as a known limit of the heuristic', () => {
    expect(hasBacktrackingRisk('^\\d+(\\.\\d+)*$')).toBe(true);
  });

  it.each(['^(.*a){20}$', '^(\\w|\\d)+$'])(
    'does not detect the shape of %s, as a known limit of the heuristic',
    (pattern) => {
      expect(hasBacktrackingRisk(pattern)).toBe(false);
    }
  );
});
