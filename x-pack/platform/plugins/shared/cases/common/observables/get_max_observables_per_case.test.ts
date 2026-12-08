/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getMaxObservablesPerCase } from './get_max_observables_per_case';

describe('getMaxObservablesPerCase', () => {
  it('is 10,000 while new observables are saved as cases-observables objects', () => {
    expect(getMaxObservablesPerCase(true)).toBe(10_000);
  });

  it('is 50 while new observables are saved in the case field', () => {
    expect(getMaxObservablesPerCase(false)).toBe(50);
  });
});
