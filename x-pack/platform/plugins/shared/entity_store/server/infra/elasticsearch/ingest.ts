/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { TransportRequestOptions } from '@elastic/elasticsearch';
import type {
  IndexName,
  QueryDslQueryContainer,
  UpdateByQueryResponse,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { waitForTaskToComplete } from './wait_for_task';
import type { WaitForTaskOptions } from './wait_for_task';
import { BulkDropAggregator } from './bulk_drop_aggregator';

/** Size at which the bulk helper sends a chunk. A page of 10,000 entities is two or three chunks. */
export const DEFAULT_INGEST_FLUSH_BYTES = 5 * 1024 * 1024; // 5MB
/** Bulk chunks in flight at the same time for one call. 1 sends the chunks one after another. */
export const DEFAULT_INGEST_CONCURRENCY = 1;
const RETRY_ON_CONFLICT = 3;

export interface UpdateByQueryWithScriptOptions {
  index: IndexName;
  query: QueryDslQueryContainer;
  script: string;
  params: Record<string, unknown>;
  signal?: AbortSignal;
  waitForTask?: Omit<WaitForTaskOptions, 'esClient' | 'taskId' | 'signal'>;
}

export const updateByQueryWithScript = async (
  esClient: ElasticsearchClient,
  options: UpdateByQueryWithScriptOptions
): Promise<{ updated: number; total: number }> => {
  const { index, query, script, params, signal, waitForTask } = options;
  const body = {
    index,
    query,
    refresh: true,
    // Uses conflicts: 'proceed' so Elasticsearch continues on version conflicts.
    // Conflicted documents are not updated.
    conflicts: 'proceed' as const,
    wait_for_completion: waitForTask === undefined,
    script: {
      source: script,
      lang: 'painless' as const,
      params,
    },
  };

  if (waitForTask !== undefined) {
    const { task } = await esClient.updateByQuery(body, { signal });
    if (task == null) {
      throw new Error('updateByQuery did not return a task id');
    }
    const response = await waitForTaskToComplete<UpdateByQueryResponse>({
      ...waitForTask,
      esClient,
      taskId: task,
      signal,
    });
    return { updated: response.updated ?? 0, total: response.total ?? 0 };
  }

  const response = await esClient.updateByQuery(body, { signal });
  return { updated: response.updated ?? 0, total: response.total ?? 0 };
};

export type IngestEntitiesTransformDocument = (
  doc: Record<string, unknown>
) => Record<string, unknown>;

interface IngestEntitiesParams {
  esClient: ElasticsearchClient;
  esqlResponse: ESQLSearchResponse;
  /** When provided, documents are upserted by this field as _id. When omitted, bulk create is used and Elasticsearch generates IDs. */
  esIdField?: string;
  targetIndex: string;
  logger: Logger;
  signal?: AbortSignal;
  fieldsToIgnore?: string[];
  /** Optional transform applied to each document before indexing (e.g. add @timestamp, reshape for entity type). */
  transformDocument?: IngestEntitiesTransformDocument;
  /** Use `true` when same-run visibility is required (e.g. LOOKUP JOIN on the latest index); `false` when downstream consumers tolerate the 1 s natural refresh window. */
  refresh: boolean | 'wait_for';
  /** Called once per document rejected by the ES bulk API. Use to increment an external dropped-docs counter. */
  onDropped?: () => void;
  /**
   * Bulk chunks sent at the same time. Defaults to 1 (one after another). More helps only when a
   * page is split into several chunks (see `flushBytes`), and a high value can fill the write
   * queue of a small cluster.
   */
  concurrency?: number;
  /** Bytes at which the bulk helper closes a chunk and sends it. Defaults to 5 MB. */
  flushBytes?: number;
}

/**
 * Per-document outcomes of one bulk write, aggregated here rather than reported per document:
 * the caller records them as three counter increments per entity page instead of one per entity.
 *
 * `noop` is a real outcome, not a rounding error — `doc_as_upsert` reports it whenever the
 * document is already byte-identical, which is common for repeatedly-seen entities. Dropped
 * documents are reported separately via `onDropped`, so the four together account for every row
 * sent: `created + updated + noop + dropped === esqlResponse.values.length`.
 */
export interface IngestEntitiesOutcome {
  created: number;
  updated: number;
  noop: number;
}

/**
 * Stores entity store documents from columnar ESQL response format using streaming bulk API.
 * It processes documents one at a time via a generator,
 * avoiding building the entire body array in memory.
 *
 * Uses helpers.bulk with a generator datasource:
 * - Processes one row at a time (minimal memory footprint)
 * - Automatic batching via flushBytes (default 5MB), sent `concurrency` chunks at a time (default 1)
 * - No intermediate arrays or full document collections in memory
 *
 * When esIdField is provided: uses update with doc_as_upsert (upsert by _id).
 * When esIdField is omitted: uses create and Elasticsearch auto-generates _id.
 *
 * Returns how many documents were created, updated and left unchanged.
 */
export async function ingestEntities({
  esClient,
  esqlResponse,
  esIdField,
  targetIndex,
  logger,
  signal,
  fieldsToIgnore,
  transformDocument,
  refresh,
  onDropped,
  concurrency = DEFAULT_INGEST_CONCURRENCY,
  flushBytes = DEFAULT_INGEST_FLUSH_BYTES,
}: IngestEntitiesParams): Promise<IngestEntitiesOutcome> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`ingest concurrency must be a positive integer, got ${concurrency}`);
  }
  if (!Number.isFinite(flushBytes) || flushBytes < 1) {
    throw new Error(`ingest flushBytes must be a positive number, got ${flushBytes}`);
  }

  const options: TransportRequestOptions = {};
  if (signal) {
    options.signal = signal;
  }

  const outcome: IngestEntitiesOutcome = { created: 0, updated: 0, noop: 0 };

  const { columns, values } = esqlResponse;
  if (values.length === 0) return outcome;

  const useUpsertById = esIdField !== undefined;
  let identityFieldIndex = -1;
  if (useUpsertById) {
    identityFieldIndex = columns.findIndex((col) => col.name === esIdField);
    if (identityFieldIndex === -1) {
      throw new Error(`Identity field "${esIdField}" not found in ESQL response columns`);
    }
  }

  const ignoreSet = new Set(fieldsToIgnore ?? []);

  const columnNameSet = new Set(columns.map((col) => col.name));
  const isMultiFieldSubField = (name: string): boolean => {
    const lastDot = name.lastIndexOf('.');
    return lastDot !== -1 && columnNameSet.has(name.substring(0, lastDot));
  };

  const columnMeta = columns.map((col) => ({
    name: col.name,
    skip:
      (useUpsertById && col.name === esIdField) ||
      ignoreSet.has(col.name) ||
      isMultiFieldSubField(col.name),
    isIdField: useUpsertById && col.name === esIdField,
  }));

  // Generator function that yields documents one at a time from columnar format
  async function* documentGenerator() {
    for (const row of values) {
      const doc: Record<string, unknown> = {};
      for (let i = 0; i < row.length; i++) {
        const { name, skip } = columnMeta[i];
        if (!skip && row[i] !== null) doc[name] = row[i];
      }

      const finalDoc = transformDocument ? transformDocument(doc) : doc;
      if (useUpsertById) {
        yield { _id: row[identityFieldIndex] as string, ...finalDoc };
      } else {
        yield finalDoc;
      }
    }
  }

  const dropAggregator = new BulkDropAggregator();

  await esClient.helpers.bulk(
    {
      datasource: documentGenerator(),
      index: targetIndex,
      // Single refresh after all batches complete
      refreshOnCompletion: refresh ? targetIndex : false,
      flushBytes,
      concurrency,
      retries: 3,
      onDocument: (doc) => {
        if (useUpsertById) {
          const { _id, ...document } = doc as { _id: string; [k: string]: unknown };
          return [
            {
              update: {
                _index: targetIndex,
                _id,
                retry_on_conflict: RETRY_ON_CONFLICT,
              },
            },
            { doc: document, doc_as_upsert: true },
          ];
        }
        return [{ create: {} }, doc];
      },
      onSuccess: ({ result }) => {
        switch ((result.update ?? result.create)?.result) {
          case 'created':
            outcome.created++;
            break;
          case 'updated':
            outcome.updated++;
            break;
          case 'noop':
            outcome.noop++;
            break;
        }
      },
      onDrop: (dropped) => {
        // Aggregated below rather than logged per doc: a systemic failure
        // (missing privileges, a read-only index) rejects every doc in the
        // batch identically, which would otherwise flood the log with one
        // line per document.
        dropAggregator.record(dropped);
        onDropped?.();
      },
    },
    options
  );

  if (dropAggregator.total > 0) {
    logger.error(
      `entity ingest dropped ${
        dropAggregator.total
      } doc(s) from bulk operation into ${targetIndex}. Failures by type: ${dropAggregator.format()}`
    );
  }

  return outcome;
}
