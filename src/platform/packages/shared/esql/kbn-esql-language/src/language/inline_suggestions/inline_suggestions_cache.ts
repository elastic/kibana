/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BoundedCache } from '../shared/bounded_cache';

// Field information depends on the index mappings, so entries expire.
const inlineSuggestionsCache = new BoundedCache<unknown>({
  maxSize: 100,
  ttlMs: 1000 * 60 * 5,
});

export function fromCache<T>(key: string): T | undefined {
  return inlineSuggestionsCache.get(key) as T | undefined;
}

export function setToCache<T>(cacheKey: string, result: T) {
  inlineSuggestionsCache.set(cacheKey, result);
}
