/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseTokenBudgets } from './parse_token_budgets';

describe('parseTokenBudgets', () => {
  it('returns no budgets for an unset setting', () => {
    expect(parseTokenBudgets(undefined).size).toBe(0);
    expect(parseTokenBudgets('').size).toBe(0);
    expect(parseTokenBudgets('{}').size).toBe(0);
  });

  it('parses a JSON string', () => {
    expect(parseTokenBudgets('{"alertzero_parent": 1000}')).toEqual(
      new Map([['alertzero_parent', 1000]])
    );
  });

  it('parses an object', () => {
    expect(parseTokenBudgets({ alertzero_parent: 1000, nightshift: 5 })).toEqual(
      new Map([
        ['alertzero_parent', 1000],
        ['nightshift', 5],
      ])
    );
  });

  it('throws for invalid values', () => {
    for (const value of [
      '{"a": 0}',
      '{"a": -1}',
      '{"a": 1.5}',
      '{"a": "100"}',
      '[1]',
      'not json',
    ]) {
      expect(() => parseTokenBudgets(value)).toThrow();
    }
  });
});
