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
    '^\\d{1,9}(\\.\\d{1,9}){0,8}$',
  ])('does not flag the pattern %s', (pattern) => {
    expect(hasBacktrackingRisk(pattern)).toBe(false);
  });

  it('flags a safe pattern that has the same shape, as a known limit of the heuristic', () => {
    expect(hasBacktrackingRisk('^\\d+(\\.\\d+)*$')).toBe(true);
  });

  it('does not detect every shape of backtracking, as a known limit of the heuristic', () => {
    expect(hasBacktrackingRisk('^(.*a){20}$')).toBe(false);
  });
});
