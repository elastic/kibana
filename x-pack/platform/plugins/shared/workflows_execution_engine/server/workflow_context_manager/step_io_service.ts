/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { JsonValue } from '@kbn/utility-types';
import type { SerializedError } from '@kbn/workflows';
import { executionIoId } from '@kbn/workflows/server';
import { StepIoCache } from './step_io_cache';
import type { OutputSizeStats } from '../lib/telemetry/events/workflows_execution/types';
import type { ExecutionsIoClient } from '../repositories/data_access_layer/implementations/executions_io/executions_io_data_client';
import type { EsExecutionIo } from '../repositories/data_access_layer/implementations/executions_io/types';
import { safeOutputSize } from '../step/errors';

export type { StepIoType } from './step_io_cache';

export type StepIoBatchValue = JsonValue | SerializedError | null | undefined;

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
}

export interface StepIoServiceInit {
  /** When set, payloads are stored on the executions IO stream as well as the step record. */
  ioClient?: ExecutionsIoClient;
  /** Maximum total byte size for the output LRU cache. `Infinity` disables eviction entirely. */
  maxBytes?: number;
  /**
   * Maximum byte size of a single output that may enter the LRU
   * (`eviction.minPayloadSize`). `Infinity` admits any size that fits the budget.
   */
  maxEntryBytes?: number;
  logger?: Logger;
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
  /** Writes queued payloads to the executions IO stream. Returns true when a create failed. */
  flush(): Promise<boolean>;
  hasPendingIo(): boolean;
}

/** Composes the opaque LRU key from IO type and accessibility context id. */
export const composeStepIoCacheKey = (
  type: 'input' | 'output' | 'error',
  contextId: string
): string => `${type}:${contextId}`;

/**
 * Owns the read cache for step outputs and routes IO reads/writes between
 * the LRU cache and `WorkflowExecutionState`.
 *
 * Callers supply `executionId` (storage) and `contextId` (accessibility).
 * The service composes the LRU key as `type` + `contextId` and does not
 * derive `contextId` from metadata. This PR admits outputs only.
 *
 * `readBatch` is the only fetch. `flush` writes queued payloads to the
 * executions IO stream; `WorkflowExecutionState` writes the step record.
 */
export class StepIoService implements StepIoWriter, StepIoLifecycle {
  private readonly ioClient?: ExecutionsIoClient;
  private readonly cache: StepIoCache;
  /** Payloads waiting for the executions IO stream. The step record is flushed separately. */
  private pendingIo = new Map<string, EsExecutionIo>();
  private readonly maxBytes: number;
  private readonly maxEntryBytes: number;
  private readonly logger?: Logger;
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
   * Elasticsearch call: outputs from the live map or LRU, inputs from
   * state, errors from the step execution. One `getStepExecutionsByIds` covers
   * the misses. A value evicted by a later insert in the same batch is still
   * in the returned map. Map keys are `executionIoId(type, executionId)`.
   */
  public async readBatch(
    refs: readonly StepIoRef[]
  ): Promise<ReadonlyMap<string, StepIoBatchValue>> {
    const uniqueRefs = this.uniqueRefs(refs);

    const result = new Map<string, StepIoBatchValue>();
    const missing: StepIoRef[] = [];
    // Live before cache so an unflushed write wins over a stamped LRU entry.
    for (const { executionId, contextId, type } of uniqueRefs) {
      const ioId = executionIoId(type, executionId);
      const live = this.pendingIo.get(ioId);
      if (live !== undefined) {
        result.set(ioId, live.value);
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

    const docs = await this.fetchStoredValues(
      missing.map((ref) => executionIoId(ref.type, ref.executionId))
    );
    const docsMap = new Map(docs.map((doc) => [doc.id, doc]));

    for (const { executionId, contextId, type } of missing) {
      const doc = docsMap.get(executionIoId(type, executionId));
      if (doc !== undefined) {
        result.set(executionIoId(type, executionId), doc.value);
        const size = doc.size ?? safeOutputSize(doc.value) ?? undefined;
        if (this.outputFitsCache(size)) {
          this.cache.set(composeStepIoCacheKey(type, contextId), doc);
        }
      }
    }
    return result;
  }

  // ----- IO writes ----------------------------------------------------------

  /**
   * Writes a step's input or output.
   *
   * - Both types are written to `WorkflowExecutionState` for persistence.
   * - Only `output` is admitted to the LRU (key = `type` + `contextId`).
   */
  public hasPendingIo(): boolean {
    return this.pendingIo.size > 0;
  }

  /**
   * Creates queued input and output documents on the executions IO stream.
   * A failed create stays queued. Step metadata, including the compatibility
   * copy of the payload, is flushed by `WorkflowExecutionState`.
   */
  public async flush(): Promise<boolean> {
    if (this.pendingIo.size === 0) {
      return false;
    }
    const ioClient = this.ioClient;
    if (!ioClient) {
      return true;
    }
    // Drop the batch before the call so a write during bulkCreate stays queued.
    const batch = this.pendingIo;
    this.pendingIo = new Map();

    try {
      const response = await ioClient.bulkCreate({
        documents: Array.from(batch.values()),
      });
      if (response.errors) {
        this.restorePending(batch, response.items);
      }
      return response.errors;
    } catch (err) {
      this.restorePending(batch);
      this.logger?.error('Failed to flush pending IO', {
        error: err instanceof Error ? err : new Error(String(err)),
      });
      return true;
    }
  }

  /**
   * Puts documents this flush did not store back into the queue.
   * A write that arrived during the call stays in front of the snapshot.
   */
  private restorePending(
    batch: ReadonlyMap<string, EsExecutionIo>,
    items?: ReadonlyArray<{ id: string; error?: unknown }>
  ): void {
    const failedIds = items
      ? new Set(items.filter((item) => item.error).map((item) => item.id))
      : undefined;
    for (const [id, document] of batch) {
      const failed = failedIds === undefined || failedIds.has(id);
      if (failed && !this.pendingIo.has(id)) {
        this.pendingIo.set(id, document);
      }
    }
  }

  public write({ executionId, contextId, type, value, sizeBytes }: StepIoWriteArgs): EsExecutionIo {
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
    if (measuredBytes !== undefined) {
      this.measuredTotalBytes += measuredBytes - (this.measuredSizes.get(executionId) ?? 0);
      this.measuredSizes.set(executionId, measuredBytes);
    }
    const cacheKey = composeStepIoCacheKey(type, contextId);
    if (this.outputFitsCache(sizeForCache)) {
      this.cache.set(cacheKey, ioEntry);
    } else {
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
  private outputFitsCache(bytes: number | undefined): boolean {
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

  public getOutputSizeStats(): OutputSizeStats {
    return {
      totalBytes: this.measuredTotalBytes,
      stepCount: this.measuredSizes.size,
    };
  }

  /** Resident outputs: live map + LRU cache (used by memory gauges). */
  public getResidentOutputStats(): {
    liveOutputs: number;
    cacheEntries: number;
    cacheBytes: number;
  } {
    return {
      liveOutputs: 0, // TODO: TO CLARIFY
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

  /** Reads from the executions IO client when configured, otherwise from the step record. */
  private async fetchStoredValues(ids: string[]): Promise<Array<EsExecutionIo>> {
    const resp = await this.ioClient?.getByIds(ids);
    const items = resp?.items ?? [];
    const found = new Map<string, EsExecutionIo>();
    for (const item of items) {
      found.set(item.document.id, item.document);
    }
    return ids.filter((id) => found.has(id)).map((id) => found.get(id) as EsExecutionIo);
  }
}
