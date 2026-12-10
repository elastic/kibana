/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDefaultRule } from './rules';
import type { BoostRule } from './types';

const rule = (isBuiltin: boolean): BoostRule => ({
  name: 'catalog',
  index_pattern: 'catalog-*',
  boost_profile: 'catalog-fast',
  priority: 0,
  is_builtin: isBuiltin,
});

describe('isDefaultRule', () => {
  it('recognizes builtin rules', () => {
    expect(isDefaultRule(rule(true))).toBe(true);
    expect(isDefaultRule(rule(false))).toBe(false);
  });
});
