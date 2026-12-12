/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RandomSource } from './types';

const MODULUS = 2147483647;
const MULTIPLIER = 48271;

/** Seeded PRNG (Park-Miller), so a load test can be repeated with the same answers and delays. */
export const createRandomSource = (seed: number = Date.now()): RandomSource => {
  let state = Math.abs(Math.floor(seed)) % MODULUS || 1;
  return () => {
    state = (state * MULTIPLIER) % MODULUS;
    return (state - 1) / (MODULUS - 1);
  };
};

export const pickOne = <T>(values: readonly T[], random: RandomSource): T =>
  values[Math.floor(random() * values.length)];
