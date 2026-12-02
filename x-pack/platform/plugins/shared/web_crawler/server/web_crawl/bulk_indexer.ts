/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { waitFor } from './document_extraction';
import { getPageKey } from './links';

// Keep requests small: `semantic_text` runs inference on every document at ingest
export const BULK_SIZE = 20;
export const MAX_BULK_BYTES = 1024 * 1024;
export const MAX_CONCURRENT_BULKS = 3;
const MAX_BUFFERED_DOCUMENTS = BULK_SIZE * MAX_CONCURRENT_BULKS;
const MAX_BUFFERED_BYTES = MAX_BULK_BYTES * MAX_CONCURRENT_BULKS;
// A cold or busy embedding model can hold a request for minutes
export const BULK_REQUEST_TIMEOUT_MS = 2 * 60_000;
export const BULK_RETRY_INITIAL_DELAY_MS = 1_000;
export const BULK_RETRY_MAX_DELAY_MS = 60_000;
/** How long a batch keeps being retried, counted from its first request. */
export const BULK_RETRY_TIMEOUT_MS = 10 * 60_000;
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);
const RETRYABLE_ERROR_NAMES = new Set([
  'TimeoutError',
  'ConnectionError',
  'NoLivingConnectionsError',
]);

export const getBulkRetryDelayMs = (attempt: number): number =>
  Math.min(BULK_RETRY_INITIAL_DELAY_MS * 2 ** attempt, BULK_RETRY_MAX_DELAY_MS);

const isRetryableError = ({ name, statusCode }: { name?: string; statusCode?: number }): boolean =>
  (statusCode !== undefined && RETRYABLE_STATUS_CODES.has(statusCode)) ||
  (name !== undefined && RETRYABLE_ERROR_NAMES.has(name));

export interface CrawledDocument {
  url: string;
  title: string;
  description?: string;
  content: string;
  depth: number;
  crawl_id: string;
  crawl_scope: string;
  crawled_at: string;
  url_host: string;
  url_path: string;
  url_path_dir1?: string;
  url_path_dir2?: string;
  url_path_dir3?: string;
}

interface BufferedDocument {
  document: CrawledDocument;
  bytes: number;
}

interface BulkIndexerOptions {
  esClient: ElasticsearchClient;
  logger: Logger;
  signal: AbortSignal;
  indexName: string;
  onIndexed: () => void;
  /** Called once, when a whole bulk request fails */
  onError: (error: Error) => void;
}

export interface BulkIndexer {
  /** Only waits when indexing has fallen behind */
  add: (document: CrawledDocument) => Promise<void>;
  /** Flushes the queue and waits for all requests */
  drain: () => Promise<void>;
  /** Waits for in-flight requests and drops what's still queued */
  settle: () => Promise<void>;
  getCounts: () => { documentsCount: number; failedCount: number; lastError?: Error };
}

/** Deterministic per page so we don't index the same page twice if it surfaces under multiple urls. */
export const getDocumentId = (url: string): string =>
  createHash('sha256').update(getPageKey(url)).digest('hex');

/**
 * Indexes crawled pages without holding up the extraction of further pages.
 *
 * A request is sent as soon as there is a document and nothing in flight, so a slow crawl indexes
 * promptly, while a fast one fills whole batches and runs several requests side by side. Requests
 * and documents that time out or that Elasticsearch turns away because it is busy are retried with
 * exponential backoff, until `BULK_RETRY_TIMEOUT_MS` has passed.
 */
export const createBulkIndexer = ({
  esClient,
  logger,
  signal,
  indexName,
  onIndexed,
  onError,
}: BulkIndexerOptions): BulkIndexer => {
  const buffer: BufferedDocument[] = [];
  let bufferedBytes = 0;
  const inFlight = new Set<Promise<void>>();
  // A page can be indexed twice if it's found again closer to a start URL. Count it once.
  const indexedIds = new Set<string>();
  let failedCount = 0;
  let lastError: Error | undefined;
  let hasFailed = false;
  let isDraining = false;

  const requestBulk = (batch: CrawledDocument[]) =>
    esClient.bulk(
      {
        index: indexName,
        operations: batch.flatMap((document) => [
          { index: { _id: getDocumentId(document.url) } },
          document,
        ]),
      },
      // Retries are ours, so a batch isn't sent again before its backoff
      { signal, requestTimeout: BULK_REQUEST_TIMEOUT_MS, maxRetries: 0 }
    );

  const send = async (batch: CrawledDocument[]): Promise<void> => {
    const startedAt = Date.now();
    let pending = batch;
    for (let attempt = 0; pending.length > 0; attempt++) {
      const retryDelayMs = getBulkRetryDelayMs(attempt);
      const canRetry = () => Date.now() - startedAt + retryDelayMs <= BULK_RETRY_TIMEOUT_MS;
      const rejected: CrawledDocument[] = [];
      try {
        const { items } = await requestBulk(pending);
        const canRetryItems = canRetry();
        items.forEach(({ index: result }, position) => {
          if (result && RETRYABLE_STATUS_CODES.has(result.status) && canRetryItems) {
            rejected.push(pending[position]);
          } else if (result?.error) {
            failedCount++;
            lastError = new Error(result.error.reason ?? result.error.type);
            logger.debug(
              `Web crawl could not index a page into ${indexName}: ${result.error.reason}`
            );
          } else {
            indexedIds.add(getDocumentId(pending[position].url));
          }
        });
        onIndexed();
      } catch (error) {
        if (signal.aborted || !isRetryableError(error) || !canRetry()) {
          throw error;
        }
        logger.debug(
          `Web crawl bulk request to ${indexName} failed, retrying in ${retryDelayMs} ms: ${error.message}`
        );
        rejected.push(...pending);
      }
      pending = rejected;
      if (pending.length > 0) {
        await waitFor(retryDelayMs, signal);
        if (signal.aborted) {
          return;
        }
      }
    }
  };

  const takeBatch = (): CrawledDocument[] => {
    const batch: CrawledDocument[] = [];
    let batchBytes = 0;
    while (
      buffer.length > 0 &&
      batch.length < BULK_SIZE &&
      (batch.length === 0 || batchBytes + buffer[0].bytes <= MAX_BULK_BYTES)
    ) {
      const [{ document, bytes }] = buffer.splice(0, 1);
      batch.push(document);
      batchBytes += bytes;
    }
    bufferedBytes -= batchBytes;
    return batch;
  };

  const pump = () => {
    while (
      !hasFailed &&
      !signal.aborted &&
      buffer.length > 0 &&
      inFlight.size < MAX_CONCURRENT_BULKS &&
      (isDraining ||
        inFlight.size === 0 ||
        buffer.length >= BULK_SIZE ||
        bufferedBytes >= MAX_BULK_BYTES)
    ) {
      const request: Promise<void> = send(takeBatch())
        .catch((error: Error) => {
          if (!hasFailed) {
            hasFailed = true;
            onError(error);
          }
        })
        .finally(() => {
          inFlight.delete(request);
          pump();
        });
      inFlight.add(request);
    }
  };

  const settle = async () => {
    while (inFlight.size > 0) {
      await Promise.all(inFlight);
    }
  };

  return {
    add: async (document) => {
      if (hasFailed || signal.aborted) {
        return;
      }
      const bytes = Buffer.byteLength(document.content);
      buffer.push({ document, bytes });
      bufferedBytes += bytes;
      pump();
      while (
        (buffer.length >= MAX_BUFFERED_DOCUMENTS || bufferedBytes >= MAX_BUFFERED_BYTES) &&
        !hasFailed &&
        !signal.aborted &&
        inFlight.size > 0
      ) {
        await Promise.race(inFlight);
      }
    },
    drain: async () => {
      isDraining = true;
      pump();
      await settle();
    },
    settle,
    getCounts: () => ({ documentsCount: indexedIds.size, failedCount, lastError }),
  };
};
