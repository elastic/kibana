/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BoundedCache } from './bounded_cache';

describe('BoundedCache', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('evicts the least recently used entry when full', () => {
    const cache = new BoundedCache<number>({ maxSize: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a');
    cache.set('c', 3);

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(3);
  });

  it('drops entries older than the time to live', () => {
    jest.useFakeTimers();
    const cache = new BoundedCache<number>({ maxSize: 2, ttlMs: 1000 });
    cache.set('a', 1);

    jest.advanceTimersByTime(1000);
    expect(cache.get('a')).toBe(1);

    jest.advanceTimersByTime(1);
    expect(cache.get('a')).toBeUndefined();
  });
});
