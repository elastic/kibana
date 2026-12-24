/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { JsonValue } from '@kbn/utility-types';
import { executionIoId } from '@kbn/workflows/server';
import { StepIoCache } from './step_io_cache';
import type { OutputSizeStats } from '../lib/telemetry/events/workflows_execution/types';
import type { ExecutionsIoClient } from '../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import type { EsExecutionIo } from '../repositories/data_access_layer/implementations/executions_io/types';
import { WorkflowExecutionStorageStoppedError } from '../repositories/data_access_layer/implementations/workflow_execution_storage_stopped_error';
import type { BulkItemResponse } from '../repositories/data_access_layer/types';
import { safeOutputSize } from '../step/errors';

export type StepIoBatchValue = JsonValue | null | undefined;

/** Durable id + accessibility id for a step IO read or write. */
export interface StepIoRef {
  /** Step-execution id used for state / Elasticsearch. */
  executionId: string;
  /** Accessibility id (step + parallel lineage); service composes the LRU key with `type`. */
  contextId: string;

  /** IO type (input, output, or error). */
  type: 'input' | 'output';
}

export interface StepIoWriteArgs {
  executionId: string;
  contextId: string;
  type: 'input' | 'output';
  value: JsonValue | null;
  sizeBytes?: number;
  /**
   * Keep this output after flush. `data.set` outputs stay resident: every later
   * `variables` read needs them, and the cache key does not include the foreach iteration.
   */
  keep?: boolean;
}

export interface StepIoServiceInit {
  /** Payloads are stored on the executions IO stream. */
  ioClient: ExecutionsIoClient;
  /** Maximum total byte size for the IO LRU cache. `Infinity` disables eviction entirely. */
  maxBytes?: number;
  /**
   * Maximum byte size of a single input or output that may enter the LRU
   * (`eviction.minPayloadSize`). `Infinity` admits any size that fits the budget.
   */
  maxEntryBytes?: number;
  logger: Logger;
}

/**
 * Read-only IO surface used by node implementations and the context manager.
 */
export interface StepIoReader {
  readBatch(refs: readonly StepIoRef[]): Promise<ReadonlyMap<string, StepIoBatchValue>>;
}

/**
 * Reader + write surface used by the per-step runtime.
 */
export interface StepIoWriter extends StepIoReader {
  write(args: StepIoWriteArgs): EsExecutionIo;
}

/**
 * Lifecycle surface used by the workflow execution loop and runtime manager only.
 */
export interface StepIoLifecycle {
  getOutputSizeStats(): OutputSizeStats;
  /** Writes every queued payload to the executions IO stream. Throws when a create fails. */
  flush(): Promise<void>;
}

/** One bulk create stays under Elasticsearch's default 100mb HTTP limit. */
const MAX_BULK_BYTES = 80 * 1024 * 1024;

/** Composes the opaque LRU key from IO type and accessibility context id. */
export const composeStepIoCacheKey = (
  type: 'input' | 'output' | 'error',
  contextId: string
): string => `${type}:${contextId}`;

/**
 * Owns the read cache for step inputs and outputs and routes IO reads/writes
 * between the LRU cache and `WorkflowExecutionState`.
 *
 * Callers supply `executionId` (storage) and `contextId` (accessibility).
 * The service composes the LRU key as `type` + `contextId` and does not
 * derive `contextId` from metadata. Inputs and outputs that fit the admit
 * and budget caps share the same LRU (foreach re-reads the loop input every
 * iteration; keeping it resident avoids an ES fetch per tick after flush).
 *
 * `readBatch` is the only fetch. `flush` writes queued payloads to the
 * executions IO stream; `WorkflowExecutionState` writes the step record.
 */
export class StepIoService implements StepIoWriter, StepIoLifecycle {
  private readonly ioClient: ExecutionsIoClient;
  private readonly cache: StepIoCache;
  /** Payloads waiting for the executions IO stream. The step record is flushed separately. */
  private pendingIo = new Map<string, EsExecutionIo>();
  /** Batch currently in `bulkCreate`. Kept for reads until the create settles. */
  private inFlightIo = new Map<string, EsExecutionIo>();
  /** Output ids that stay readable after a successful flush (`data.set`). */
  private keepAfterFlush = new Set<string>();
  /** `data.set` outputs that survived flush, keyed by executions IO id. */
  private keptOutputs = new Map<string, EsExecutionIo>();
  private readonly maxBytes: number;
  private readonly maxEntryBytes: number;
  private readonly logger: Logger;
  /** Execution-wide sizes of outputs written with a measured byte count, for telemetry. */
  private readonly measuredSizes = new Map<string, number>();
  private measuredTotalBytes = 0;

  constructor({
    ioClient,
    maxBytes = Infinity,
    maxEntryBytes = Infinity,
    logger,
  }: StepIoServiceInit) {
    this.ioClient = ioClient;
    this.maxBytes = maxBytes;
    this.maxEntryBytes = maxEntryBytes;
    this.logger = logger;
    this.cache = new StepIoCache(maxBytes, logger);
  }

  /**
   * Returns every requested value. Resident values come back with no
   * Elasticsearch call: pending writes, then the LRU. One `getByIds` covers
   * the misses. A write that lands during that fetch wins over the stored
   * document. A value evicted by a later insert in the same batch is still
   * in the returned map. Map keys are `executionIoId(type, executionId)`.
   */
  public async readBatch(
    refs: readonly StepIoRef[]
  ): Promise<ReadonlyMap<string, StepIoBatchValue>> {
    const uniqueRefs = this.uniqueRefs(refs);

    const result = new Map<string, StepIoBatchValue>();
    const missing: StepIoRef[] = [];
    // Pending write, then a data.set output kept after flush, then the LRU.
    // An unflushed write wins over both.
    for (const { executionId, contextId, type } of uniqueRefs) {
      const ioId = executionIoId(type, executionId);
      const live = this.liveIo(ioId);
      const kept = live ?? this.keptOutputs.get(ioId);
      if (kept !== undefined) {
        result.set(ioId, kept.value);
      } else {
        const cached = this.cache.get(composeStepIoCacheKey(type, contextId));
        if (cached !== undefined && cached.executionId === executionId) {
          result.set(ioId, cached.value);
        } else {
          missing.push({ executionId, contextId, type });
        }
      }
    }
    if (missing.length === 0) {
      return result;
    }

    const missingResult = await this.fetchAndCacheMissing(missing);
    missingResult.entries().forEach(([key, value]) => {
      result.set(key, value);
    });
    return result;
  }

  /** Loads cache misses. A write that arrived during the fetch wins over the stored document. */
  private async fetchAndCacheMissing(
    missing: readonly StepIoRef[]
  ): Promise<Map<string, StepIoBatchValue>> {
    const result = new Map<string, StepIoBatchValue>();
    const docs = await this.fetchStoredValues(
      missing.map((ref) => executionIoId(ref.type, ref.executionId))
    );
    const docsMap = new Map(docs.map((doc) => [doc.id, doc]));

    for (const { executionId, contextId, type } of missing) {
      const ioId = executionIoId(type, executionId);
      const live = this.liveIo(ioId);
      if (live !== undefined) {
        result.set(ioId, live.value);
      } else {
        const doc = docsMap.get(ioId);
        if (doc !== undefined) {
          result.set(ioId, doc.value);
          this.recordFetchedOutputSize(executionId, doc);
          const size = doc.size ?? safeOutputSize(doc.value) ?? undefined;
          if (this.entryFitsCache(size)) {
            this.cache.set(composeStepIoCacheKey(type, contextId), doc);
          }
        }
      }
    }
    return result;
  }

  // ----- IO writes ----------------------------------------------------------

  /**
   * Creates every queued input and output document on the executions IO stream,
   * including documents written while a create is in flight. Each create stays
   * within 80MB unless a single document is larger. A failed create is not
   * attempted again: the IO client retries transient errors, and any error
   * that remains fails the execution.
   */
  public async flush(): Promise<void> {
    while (this.pendingIo.size > 0) {
      const batch = this.takeFlushBatch();

      try {
        const response = await this.ioClient.bulkCreate({
          documents: batch,
        });
        if (response.errors) {
          throw new Error(ioStoreFailureMessage(response.items));
        }
        this.clearInFlight(batch, true);
      } catch (err) {
        // Drop the failed batch so a later flush does not send it again.
        // A newer write of the same id, and documents not in this batch, stay queued.
        this.clearInFlight(batch);
        const error = err instanceof Error ? err : new Error(String(err));
        if (error instanceof WorkflowExecutionStorageStoppedError) {
          this.logger.warn(
            'Failed to flush pending IO: execution storage stopped during shutdown',
            {
              error,
              batchSize: batch.length,
              executionIds: [...new Set(batch.map((entry) => entry.executionId))],
            }
          );
        } else {
          this.logger.error('Failed to flush pending IO', { error });
        }
        throw error;
      }
    }
  }

  /** Moves the next create budget from `pendingIo` into `inFlightIo`. */
  private takeFlushBatch(): EsExecutionIo[] {
    const batch: EsExecutionIo[] = [];
    let batchBytes = 0;

    for (const entry of this.pendingIo.values()) {
      const entryBytes = entry.size ?? 0;
      // A single document larger than the budget is sent alone.
      if (batch.length > 0 && batchBytes + entryBytes > MAX_BULK_BYTES) {
        break;
      }
      batch.push(entry);
      batchBytes += entryBytes;
    }

    for (const entry of batch) {
      this.pendingIo.delete(entry.id);
      this.inFlightIo.set(entry.id, entry);
    }
    return batch;
  }

  private clearInFlight(entries: readonly EsExecutionIo[], keepDataSetOutputs = false): void {
    for (const entry of entries) {
      if (this.inFlightIo.get(entry.id) === entry) {
        this.inFlightIo.delete(entry.id);
        if (keepDataSetOutputs && this.keepAfterFlush.has(entry.id)) {
          this.keptOutputs.set(entry.id, entry);
        }
      }
    }
  }

  /** Unflushed write first, then the document currently in `bulkCreate`. */
  private liveIo(ioId: string): EsExecutionIo | undefined {
    return this.pendingIo.get(ioId) ?? this.inFlightIo.get(ioId);
  }

  public write({
    executionId,
    contextId,
    type,
    value,
    sizeBytes,
    keep,
  }: StepIoWriteArgs): EsExecutionIo {
    const measuredBytes =
      sizeBytes !== undefined && Number.isFinite(sizeBytes) && sizeBytes >= 0
        ? sizeBytes
        : undefined;
    const sizeForCache = measuredBytes ?? safeOutputSize(value) ?? undefined;
    const ioEntry: EsExecutionIo = {
      id: executionIoId(type, executionId),
      executionId,
      type,
      value,
      size: sizeForCache,
      '@timestamp': new Date().toISOString(),
    };
    this.pendingIo.set(ioEntry.id, ioEntry);
    if (keep && type === 'output') {
      this.keepAfterFlush.add(ioEntry.id);
    }
    if (type === 'output' && measuredBytes !== undefined) {
      this.measuredTotalBytes += measuredBytes - (this.measuredSizes.get(executionId) ?? 0);
      this.measuredSizes.set(executionId, measuredBytes);
    }
    const cacheKey = composeStepIoCacheKey(type, contextId);
    if (this.entryFitsCache(sizeForCache)) {
      this.cache.set(cacheKey, ioEntry);
    } else {
      // Drop a prior resident entry for this key when the new value cannot fit
      // (oversized replace must not leave a stale smaller payload).
      this.cache.delete(cacheKey);
    }

    return ioEntry;
  }

  /**
   * True when `bytes` may enter the LRU: at most `eviction.minPayloadSize` and
   * at most the total `eviction.maxCacheSize` budget (when those caps are finite).
   * Rejecting oversized entries here avoids `lru-cache.set` deleting an existing
   * smaller key for the same accessibility id when the entry cannot fit.
   */
  private entryFitsCache(bytes: number | undefined): boolean {
    if (bytes === undefined) {
      return false;
    }
    if (Number.isFinite(this.maxEntryBytes) && bytes > this.maxEntryBytes) {
      return false;
    }
    if (Number.isFinite(this.maxBytes) && bytes > this.maxBytes) {
      return false;
    }
    return true;
  }

  // ----- Telemetry ----------------------------------------------------------

  /** Counts an output loaded from storage when this process has not measured it yet. */
  private recordFetchedOutputSize(executionId: string, doc: EsExecutionIo): void {
    if (doc.type !== 'output' || this.measuredSizes.has(executionId)) {
      return;
    }
    const measured = doc.size !== undefined && doc.size > 0 ? doc.size : safeOutputSize(doc.value);
    if (measured === null || !Number.isFinite(measured) || measured < 0) {
      return;
    }
    this.measuredTotalBytes += measured;
    this.measuredSizes.set(executionId, measured);
  }

  public getOutputSizeStats(): OutputSizeStats {
    return {
      totalBytes: this.measuredTotalBytes,
      stepCount: this.measuredSizes.size,
    };
  }

  /** Resident LRU entries (used by memory gauges). */
  public getResidentOutputStats(): {
    cacheEntries: number;
    cacheBytes: number;
  } {
    return {
      cacheEntries: this.cache.size,
      cacheBytes: this.cache.totalBytes,
    };
  }

  private uniqueRefs(refs: ReadonlyArray<StepIoRef>): StepIoRef[] {
    const seen = new Set<string>();
    const unique: StepIoRef[] = [];
    for (const ref of refs) {
      if (!seen.has(ref.type + ref.executionId)) {
        seen.add(ref.type + ref.executionId);
        unique.push(ref);
      }
    }
    return unique;
  }

  /** Reads stored payloads from the executions IO client. */
  private async fetchStoredValues(ids: string[]): Promise<Array<EsExecutionIo>> {
    const resp = await this.ioClient.getByIds(ids);
    const items = resp.items;
    const found = new Map<string, EsExecutionIo>();
    for (const item of items) {
      found.set(item.document.id, item.document);
    }
    return ids.filter((id) => found.has(id)).map((id) => found.get(id) as EsExecutionIo);
  }
}

const MAX_IO_STORE_FAILURES = 3;
const MAX_IO_STORE_FAILURE_REASON_LENGTH = 300;

/** Names the create failures so the execution error can keep the original cause. */
function ioStoreFailureMessage(items: readonly BulkItemResponse[]): string {
  const failures = items.filter((item) => item.error);
  if (failures.length === 0) {
    return 'Failed to store step input or output';
  }
  const shown = failures.slice(0, MAX_IO_STORE_FAILURES).map((item) => {
    const type = item.error?.type ?? 'error';
    const reason = (item.error?.reason ?? 'unknown').slice(0, MAX_IO_STORE_FAILURE_REASON_LENGTH);
    return `${item.id} ${type}: ${reason}`;
  });
  const remaining = failures.length - shown.length;
  const more = remaining > 0 ? `; ${remaining} more` : '';
  return `${shown.join('; ')}${more}`;
}
