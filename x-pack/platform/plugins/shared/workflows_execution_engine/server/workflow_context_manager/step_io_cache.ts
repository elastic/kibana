/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LRUCache } from 'lru-cache';
import type { Logger } from '@kbn/core/server';
import type { EsExecutionIo } from '../repositories/data_access_layer/implementations/executions_io/types';
import { safeOutputSize } from '../step/errors';

// lru-cache only accepts positive integer sizes; unmeasured or empty values count as 1 byte.
const toValidSize = (bytes: number | null | undefined): number =>
  bytes != null && Number.isFinite(bytes) ? Math.max(1, Math.ceil(bytes)) : 1;

/**
 * Byte-bounded LRU for step IO. Keys are opaque strings supplied by
 * {@link StepIoService} (composed as `type` + accessibility `contextId`).
 * Entries carry `executionId` so a hit can be validated against the request.
 */
export class StepIoCache {
  private readonly lru: LRUCache<string, EsExecutionIo>;
  /** Entries removed by LRU pressure (`dispose` reason `evict`), not explicit deletes. */
  private evictionCount = 0;

  /**
   * @param maxBytes Byte budget. `Infinity` means no eviction. `0` (or less) keeps
   * nothing resident: lru-cache treats a `maxSize` of 0 as unbounded and rejects
   * non-finite values, so both are mapped to valid sizes here.
   */
  constructor(maxBytes: number, logger?: Logger) {
    const cacheLogger = logger?.get('step_io_cache');
    let maxSize = 1;
    if (maxBytes > 0) {
      maxSize = Number.isFinite(maxBytes) ? Math.floor(maxBytes) || 1 : Number.MAX_SAFE_INTEGER;
    }
    this.lru = new LRUCache({
      maxSize,
      // Fallback size used when the caller does not supply an explicit byte count.
      sizeCalculation: (entry: EsExecutionIo) =>
        entry.size ?? toValidSize(safeOutputSize(entry.value)),
      dispose: (_entry, key, reason) => {
        if (reason !== 'evict') {
          return;
        }
        this.evictionCount += 1;
        cacheLogger?.debug(
          `evicted step output [key=${key}] [cacheBytes=${this.lru.calculatedSize}]`
        );
      },
    });
  }

  public get(key: string): EsExecutionIo | undefined {
    return this.lru.get(key);
  }

  /**
   * Stores a step IO value. When `bytes` is supplied it is used directly
   * (caller already knows the size, avoids a redundant JSON.stringify).
   * When omitted, `sizeCalculation` measures the entry automatically.
   */
  public set(key: string, entry: EsExecutionIo): void {
    this.lru.set(key, entry);
  }

  public has(key: string): boolean {
    return this.lru.has(key);
  }

  public delete(key: string): void {
    this.lru.delete(key);
  }

  /** Iterates resident entries (used for unique-resident memory accounting). */
  public forEach(fn: (entry: EsExecutionIo, key: string) => void): void {
    this.lru.forEach((entry, key) => {
      fn(entry, key);
    });
  }

  public get totalBytes(): number {
    return this.lru.calculatedSize;
  }

  public get size(): number {
    return this.lru.size;
  }

  /** Count of entries removed because the byte budget could not hold them. */
  public get evictions(): number {
    return this.evictionCount;
  }
}
