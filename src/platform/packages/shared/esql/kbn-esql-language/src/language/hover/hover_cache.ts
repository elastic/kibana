/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BoundedCache } from '../shared/bounded_cache';

// Policies can change while the editor is open, so entries expire.
const hoverCache = new BoundedCache<Array<{ value: string }>>({
  maxSize: 200,
  ttlMs: 1000 * 60 * 5,
});

export function fromCache(key: string): Array<{ value: string }> | undefined {
  return hoverCache.get(key);
}

export function setToCache(cacheKey: string, result: Array<{ value: string }>) {
  hoverCache.set(cacheKey, result);
}
