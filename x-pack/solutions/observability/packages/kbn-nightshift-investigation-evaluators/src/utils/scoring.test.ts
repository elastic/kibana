/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { clampUnitScore } from './scoring';

describe('clampUnitScore', () => {
  it('bounds values into [0, 1] and defaults non-finite input to 0', () => {
    expect(clampUnitScore(0.42)).toBe(0.42);
    expect(clampUnitScore(-1)).toBe(0);
    expect(clampUnitScore(2)).toBe(1);
    expect(clampUnitScore(Infinity)).toBe(0);
  });
});
