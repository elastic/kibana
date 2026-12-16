/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { LRUCache } from 'lru-cache';
import type { DataViewFieldBase } from '@kbn/es-query';

// Entries expire because they are stored per index pattern (`.alerts-*` by default), not per
// index, and the type of a field under a pattern can change while Kibana runs. For example,
// `kibana.alert.evaluation.value` is a `keyword` in the stack alerts index and a `scaled_float`
// in the observability ones, so it becomes a conflict once both exist. Without a time limit the
// type that was read first would be used until Kibana restarts.
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_SIZE = 1000;

/** The data view field of a mapped field, or `null` when the field is mapped but left out of data views. */
export type CachedDataViewField = DataViewFieldBase | null;

// The cache cannot hold `null` as a value, so the field is wrapped.
interface CacheEntry {
  readonly field: CachedDataViewField;
}

export interface DataViewFieldCacheOptions {
  ttlMs?: number;
  maxSize?: number;
}

const toKey = (index: string, fieldName: string): string => `${index}\0${fieldName}`;

/** Remembers the data view fields of mapped fields, by index and field name, for a limited time. */
export class DataViewFieldCache {
  private readonly entries: LRUCache<string, CacheEntry>;

  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxSize = DEFAULT_MAX_SIZE,
  }: DataViewFieldCacheOptions = {}) {
    this.entries = new LRUCache({ max: maxSize, ttl: ttlMs });
  }

  /** Returns the stored field, or `undefined` when nothing is stored for the index and field name. */
  public get(index: string, fieldName: string): CachedDataViewField | undefined {
    return this.entries.get(toKey(index, fieldName))?.field;
  }

  public set(index: string, fieldName: string, field: CachedDataViewField): void {
    this.entries.set(toKey(index, fieldName), { field });
  }
}
