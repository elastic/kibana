/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewFieldBase } from '@kbn/es-query';

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_SIZE = 1000;

/** The data view field of a mapped field, or `null` when the field is mapped but left out of data views. */
export type CachedDataViewField = DataViewFieldBase | null;

interface CacheEntry {
  readonly field: CachedDataViewField;
  readonly expiresAt: number;
}

export interface DataViewFieldCacheOptions {
  ttlMs?: number;
  maxSize?: number;
}

const toKey = (index: string, fieldName: string): string => `${index}\0${fieldName}`;

/** Remembers the data view fields of mapped fields, by index and field name, for a limited time. */
export class DataViewFieldCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  private readonly maxSize: number;

  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxSize = DEFAULT_MAX_SIZE,
  }: DataViewFieldCacheOptions = {}) {
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
  }

  /** Returns the stored field, or `undefined` when nothing is stored for the index and field name. */
  public get(index: string, fieldName: string): CachedDataViewField | undefined {
    const key = toKey(index, fieldName);
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.field;
  }

  public set(index: string, fieldName: string, field: CachedDataViewField): void {
    const key = toKey(index, fieldName);
    this.entries.delete(key);
    if (this.entries.size >= this.maxSize) {
      // A Map iterates in insertion order, so the first key is the oldest entry.
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { field, expiresAt: Date.now() + this.ttlMs });
  }
}
