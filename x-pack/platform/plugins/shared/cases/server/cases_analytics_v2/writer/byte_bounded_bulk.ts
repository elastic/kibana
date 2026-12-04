/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkIndexOperation, BulkResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';

const DEFAULT_TARGET_BYTES = 5 * 1024 * 1024;

interface IndexEntry {
  header: { index: BulkIndexOperation & { _id: string } };
  document: object;
}

interface ByteBoundedBulkOptions {
  esClient: ElasticsearchClient;
  entries: Iterable<IndexEntry>;
  targetBytes?: number;
  onResponse: (ids: string[], response: BulkResponse) => void;
  onDocumentTooLarge: (id: string, bytes: number) => void;
}

/** Sends full index operations in order, splitting to fit a smaller server limit on HTTP 413. */
export const sendByteBoundedBulk = async ({
  esClient,
  entries,
  targetBytes = DEFAULT_TARGET_BYTES,
  onResponse,
  onDocumentTooLarge,
}: ByteBoundedBulkOptions): Promise<void> => {
  type Batch = Array<IndexEntry & { bytes: number }>;

  const send = async (batch: Batch): Promise<void> => {
    let response: BulkResponse;
    try {
      response = await esClient.bulk({
        operations: batch.flatMap(({ header, document }) => [header, document]),
      });
    } catch (error) {
      if (error?.statusCode !== 413 && error?.meta?.statusCode !== 413) throw error;

      if (batch.length === 1) {
        const [{ header, bytes }] = batch;
        onDocumentTooLarge(header.index._id, bytes);
      } else {
        const mid = Math.floor(batch.length / 2);
        await send(batch.slice(0, mid));
        await send(batch.slice(mid));
      }
      return;
    }

    onResponse(
      batch.map(({ header }) => header.index._id),
      response
    );
  };

  let batch: Batch = [];
  let batchBytes = 0;
  for (const { header, document } of entries) {
    // ES NDJSON terminates both lines (including the last document) with an LF.
    const bytes =
      Buffer.byteLength(JSON.stringify(header)) + Buffer.byteLength(JSON.stringify(document)) + 2;
    if (batch.length && batchBytes + bytes > targetBytes) {
      await send(batch);
      batch = [];
      batchBytes = 0;
    }
    // A single document above the target may still fit the cluster's actual HTTP limit.
    batch.push({ header, document, bytes });
    batchBytes += bytes;
  }
  if (batch.length) await send(batch);
};
