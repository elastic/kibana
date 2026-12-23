/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IDependencyMap } from '../../../common/dependency_map';
import { joinKey } from './constants';

/** Answers each distinct read once, so one pass over many signals does not repeat reads. */
export const memoizeDependencyMap = (map: IDependencyMap): IDependencyMap => {
  const edges = new Map<string, ReturnType<IDependencyMap['edgesOf']>>();
  const neighborhoods = new Map<string, ReturnType<IDependencyMap['neighborhoodOf']>>();
  const once = <T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>) => {
    const cached = cache.get(key);
    if (cached) {
      return cached;
    }
    const pending = read();
    cache.set(key, pending);
    return pending;
  };
  return {
    edgesOf: (params) =>
      once(edges, joinKey(params.sourceId, params.service), () => map.edgesOf(params)),
    neighborhoodOf: (params) =>
      once(neighborhoods, joinKey(params.sourceId, params.service, String(params.depth)), () =>
        map.neighborhoodOf(params)
      ),
  };
};
