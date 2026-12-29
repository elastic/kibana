/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IDependencyMap } from '../../../common/dependency_map';
import { memoizeDependencyMap } from './memoize_dependency_map';

describe('memoizeDependencyMap', () => {
  it('reads each service of a source once per depth, and keeps sources apart', async () => {
    const map: IDependencyMap = {
      edgesOf: jest.fn(async () => ({ edges: [], coverage: 'complete' as const })),
      neighborhoodOf: jest.fn(async ({ service }) => ({
        root: service,
        edges: [],
        coverage: 'complete' as const,
      })),
    };
    const memoized = memoizeDependencyMap(map);

    await Promise.all([
      memoized.edgesOf({ service: 'cart', sourceId: 'a' }),
      memoized.edgesOf({ service: 'cart', sourceId: 'a' }),
      memoized.edgesOf({ service: 'cart', sourceId: 'b' }),
      memoized.neighborhoodOf({ service: 'cart', sourceId: 'a', depth: 3 }),
      memoized.neighborhoodOf({ service: 'cart', sourceId: 'a', depth: 3 }),
      memoized.neighborhoodOf({ service: 'cart', sourceId: 'a', depth: 2 }),
    ]);

    expect(map.edgesOf).toHaveBeenCalledTimes(2);
    expect(map.neighborhoodOf).toHaveBeenCalledTimes(2);
  });
});
