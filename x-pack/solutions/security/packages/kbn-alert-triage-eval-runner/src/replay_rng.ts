/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from '@kbn/alert-triage-testbed';
import type { Rng } from './replay_types';

const UINT32 = 0x100000000;

export const unitOf = (key: string): number => parseInt(sha256(key).slice(0, 8), 16) / UINT32;

export const createRng = (seed: string): Rng => {
  let counter = 0;
  const next = (): number => {
    counter += 1;
    return unitOf(`${seed}:${counter}`);
  };
  return {
    next,
    int: (bound) => Math.floor(next() * bound),
    normal: () => {
      const u = Math.max(next(), Number.MIN_VALUE);
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
    },
  };
};
