/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

interface BoundedCacheEntry<T> {
  value: T;
  timestamp: number;
}

/** A least-recently-used cache with a maximum size and an optional time to live. */
export class BoundedCache<T> {
  private readonly entries = new Map<string, BoundedCacheEntry<T>>();

  constructor(private readonly options: { maxSize: number; ttlMs?: number }) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }

    this.entries.delete(key);
    if (this.options.ttlMs !== undefined && Date.now() - entry.timestamp > this.options.ttlMs) {
      return undefined;
    }

    // Re-insert to mark it as the most recently used
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    while (this.entries.size >= this.options.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, { value, timestamp: Date.now() });
  }
}
