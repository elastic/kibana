/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceGroupingStrategy } from './types';

/** A score for strategies in tests that don't read it. */
export const EMPTY_STRATEGY_SCORE: Pick<ServiceGroupingStrategy, 'score' | 'metrics'> = {
  score: 0,
  metrics: {
    coverage: 0,
    locality: 0,
    modularity: 0,
    balance: 0,
    groupCount: 0,
    largestGroupShare: 0,
    singletonShare: 0,
  },
};
