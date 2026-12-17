/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getEsqlVariableProblems } from './get_esql_variable_problems';
import type { EsqlRequestContext } from './get_esql_variable_problems';

describe('getEsqlVariableProblems', () => {
  it('finds nothing without a query', () => {
    const none = { unbound: [], empty: [] };
    expect(getEsqlVariableProblems(undefined)).toEqual(none);
    expect(getEsqlVariableProblems({ params: [{ a: 1 }] })).toEqual(none);
  });

  it('returns the value and identifier variables that have no param, once each', () => {
    const query = 'FROM logs | WHERE bytes > ?a AND host == ?a | STATS c = COUNT() BY ??b, ?c';
    expect(getEsqlVariableProblems({ query, params: [{ c: 'x' }] })).toEqual({
      unbound: ['a', 'b'],
      empty: [],
    });
  });

  it.each([[''], [[]], [null]])('treats the value %j as empty', (value) => {
    expect(
      getEsqlVariableProblems({ query: 'FROM logs | LIMIT ?a', params: [{ a: value }] })
    ).toEqual({ unbound: [], empty: ['a'] });
  });

  it.each([[0], [false], ['logs'], [['logs']]])('treats the value %j as a selection', (value) => {
    expect(
      getEsqlVariableProblems({ query: 'FROM logs | LIMIT ?a', params: [{ a: value }] })
    ).toEqual({ unbound: [], empty: [] });
  });

  it('separates unbound from empty variables', () => {
    const query = 'FROM logs | WHERE a == ?missing AND b IN (?none) AND c == ?chosen';
    const params = [{ none: [] }, { chosen: 'x' }];
    expect(getEsqlVariableProblems({ query, params })).toEqual({
      unbound: ['missing'],
      empty: ['none'],
    });
  });

  it('finds nothing when every variable has a value', () => {
    const query = 'FROM logs | WHERE @timestamp > ?_tstart AND @timestamp < ?_tend';
    const params = [{ _tstart: '2026-01-01' }, { _tend: '2026-01-02' }];
    expect(getEsqlVariableProblems({ query, params })).toEqual({ unbound: [], empty: [] });
  });

  it('ignores question marks inside literals and comments', () => {
    const query = [
      'FROM logs',
      '| WHERE message LIKE "what?not_a_var" // ?comment_var',
      '| WHERE a == """?triple""" /* ?block_var */',
      '| KEEP `?quoted_field`',
    ].join('\n');
    expect(getEsqlVariableProblems({ query })).toEqual({ unbound: [], empty: [] });
  });

  it('ignores positional parameters', () => {
    expect(getEsqlVariableProblems({ query: 'FROM logs | LIMIT ?1 | WHERE a == ?' })).toEqual({
      unbound: [],
      empty: [],
    });
  });

  it('ignores the built-in time variables', () => {
    const query =
      'FROM logs | WHERE @timestamp > ?_tstart AND @timestamp < ?_tend AND a == ?region';
    expect(getEsqlVariableProblems({ query })).toEqual({ unbound: ['region'], empty: [] });
  });

  it('ignores params that are not named, including null', () => {
    // Positional params are plain values, and any of them can be null.
    const params = [null, 5, 'text', ['a']] as unknown as EsqlRequestContext['params'];
    expect(getEsqlVariableProblems({ query: 'FROM logs | LIMIT ?a', params })).toEqual({
      unbound: ['a'],
      empty: [],
    });
  });
});
