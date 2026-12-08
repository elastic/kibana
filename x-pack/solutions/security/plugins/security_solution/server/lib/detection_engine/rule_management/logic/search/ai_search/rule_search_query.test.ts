/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { topRules } from './rule_search_query';

const scored = (scores: number[]) =>
  scores.map((score, index) => ({ ruleId: `rule-${index}`, score }));

describe('topRules', () => {
  it('returns no rules for no input', () => {
    expect(topRules([])).toEqual([]);
  });

  it('returns no rules when the best score is below 0.10', () => {
    expect(topRules(scored([0.09, 0.05, -0.1]))).toEqual([]);
  });

  it('returns the first 20 rules in order, with no cut for each rule', () => {
    const input = scored([0.1, ...Array.from({ length: 24 }, () => -0.2)]);
    expect(topRules(input)).toEqual(input.slice(0, 20));
  });
});
