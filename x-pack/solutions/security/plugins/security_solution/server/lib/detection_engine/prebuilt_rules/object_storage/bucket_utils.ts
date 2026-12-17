/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-server';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../logic/rule_assets/prebuilt_rule_assets_type';
import type { BucketReader } from './bucket_reader';
import { objectPath, sha256Ref } from './bucket_reader';
import type { BucketEvent, BucketHead, BucketObjectBody } from './bucket_schemas';
import { headSchema, objectBodySchema } from './bucket_schemas';

export const SECURITY_RULE_CONTENT_TYPE = 'security-rule';
export const WRITE_BATCH_SIZE = 200;
export const FETCH_CONCURRENCY = 20;
export const MEMORY_SAMPLING_INTERVAL_MS = 50;

export interface WriteCounters {
  written: number;
  revoked: number;
  skipped: number;
}

export async function fetchHead(
  reader: BucketReader,
  channel: string,
  now: Date
): Promise<BucketHead> {
  const bytes = await reader.read(`v1/channels/${channel}/head.json`);

  if (!bytes) {
    throw new Error(`Channel [${channel}] has no head.json`);
  }

  const head = headSchema.parse(JSON.parse(bytes.toString('utf8')));

  if (head.channel !== channel) {
    throw new Error(`Head channel [${head.channel}] does not match requested [${channel}]`);
  }

  if (new Date(head.expires_at).getTime() <= now.getTime()) {
    throw new Error(`Channel [${channel}] head expired at ${head.expires_at}`);
  }

  return head;
}

export async function fetchObject(
  reader: BucketReader,
  ref: { hash: string; size?: number }
): Promise<BucketObjectBody> {
  const bytes = await readVerified(reader, objectPath(ref.hash), ref.hash, ref.size);

  return objectBodySchema.parse(JSON.parse(bytes.toString('utf8')));
}

export async function writeObjects(
  repository: ISavedObjectsRepository,
  items: Array<{ event: BucketEvent; body: BucketObjectBody | null }>,
  result: WriteCounters
): Promise<void> {
  const ruleItems = items.filter(({ event }) => event.content_type === SECURITY_RULE_CONTENT_TYPE);

  result.skipped += items.length - ruleItems.length;

  const toCreate = ruleItems.flatMap(({ event, body }) =>
    event.op !== 'revoke' && body ? [{ event, body }] : []
  );
  const toDelete = ruleItems.filter(({ event }) => event.op === 'revoke');

  if (toCreate.length > 0) {
    const { saved_objects: created } = await repository.bulkCreate(
      toCreate.map(({ body }) => ({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id: body.id,
        attributes: body.attributes,
      })),
      { overwrite: true }
    );
    const failed = created.filter(isSavedObjectErrorResult);

    result.written += created.length - failed.length;

    if (failed.length > 0) {
      throw new Error(
        `Failed to write ${failed.length} prebuilt rule asset(s), first error: ${failed[0].id}: ${failed[0].error.message}`
      );
    }
  }

  if (toDelete.length > 0) {
    const { statuses } = await repository.bulkDelete(
      toDelete.map(({ event }) => ({
        type: PREBUILT_RULE_ASSETS_SO_TYPE,
        id: `${event.item_id}_${event.version}`,
      }))
    );
    const failed = statuses.filter((status) => status.error);

    result.revoked += statuses.length - failed.length;

    if (failed.length > 0) {
      throw new Error(
        `Failed to delete ${failed.length} prebuilt rule asset(s), first error: ${failed[0].id}: ${failed[0].error?.message}`
      );
    }
  }
}

export async function readVerified(
  reader: BucketReader,
  path: string,
  expectedRef: string,
  expectedSize?: number
): Promise<Buffer> {
  const bytes = await reader.read(path);

  if (!bytes) {
    throw new Error(`Bucket file is missing: ${path}`);
  }

  if (expectedSize !== undefined && bytes.length !== expectedSize) {
    throw new Error(`Size mismatch for ${path}: expected ${expectedSize}, got ${bytes.length}`);
  }

  if (sha256Ref(bytes) !== expectedRef) {
    throw new Error(`Hash mismatch for ${path}`);
  }

  return bytes;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;

      results[index] = await mapper(items[index]);
    }
  });

  await Promise.all(workers);

  return results;
}

export interface MeteredBucketReader extends BucketReader {
  stats: { files: number; bytes: number };
}

export function createMeteredReader(reader: BucketReader): MeteredBucketReader {
  const stats = { files: 0, bytes: 0 };

  return {
    source: reader.source,
    stats,
    async read(relativePath) {
      const bytes = await reader.read(relativePath);

      if (bytes) {
        stats.files += 1;
        stats.bytes += bytes.length;
      }

      return bytes;
    },
  };
}

export interface MemoryPeakDeltas {
  heapUsed: number;
  /** Memory of Buffers and other C++ objects bound to JS objects, includes `arrayBuffers`. */
  external: number;
  rss: number;
}

export interface MemorySampler {
  /** Records current memory usage, call it right after synchronous allocation heavy steps. */
  sample(): void;
  /** Stops periodic sampling and returns peak usage growth over the baseline. */
  stop(): MemoryPeakDeltas;
}

/**
 * Tracks peak process memory growth during an operation. Memory usage is process wide, so concurrent
 * work is included and the result is an upper bound of the memory consumed by the operation.
 */
export function createMemorySampler(intervalMs = MEMORY_SAMPLING_INTERVAL_MS): MemorySampler {
  const baseline = process.memoryUsage();
  const peak = { heapUsed: baseline.heapUsed, external: baseline.external, rss: baseline.rss };

  function sample(): void {
    const { heapUsed, external, rss } = process.memoryUsage();

    peak.heapUsed = Math.max(peak.heapUsed, heapUsed);
    peak.external = Math.max(peak.external, external);
    peak.rss = Math.max(peak.rss, rss);
  }

  const timer = setInterval(sample, intervalMs);

  timer.unref();

  return {
    sample,
    stop() {
      clearInterval(timer);
      sample();

      return {
        heapUsed: peak.heapUsed - baseline.heapUsed,
        external: peak.external - baseline.external,
        rss: peak.rss - baseline.rss,
      };
    },
  };
}

export function formatMemoryPeak({ heapUsed, external, rss }: MemoryPeakDeltas): string {
  return `peak memory growth heap +${formatBytes(heapUsed)}, external +${formatBytes(
    external
  )}, rss +${formatBytes(rss)}`;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes}B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
