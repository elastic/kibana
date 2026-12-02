/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gunzipSync } from 'zlib';
import semver from 'semver';
import type { Logger } from '@kbn/core/server';
import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-server';
import { PREBUILT_RULE_ASSETS_SO_TYPE } from '../logic/rule_assets/prebuilt_rule_assets_type';
import type { BucketReader } from './bucket_reader';
import { objectPath, sha256Ref } from './bucket_reader';
import type {
  BucketEvent,
  BucketHead,
  BucketManifest,
  BucketObjectBody,
  BucketPackEntry,
  BucketSegment,
} from './bucket_schemas';
import {
  headSchema,
  manifestSchema,
  objectBodySchema,
  packEntrySchema,
  segmentSchema,
} from './bucket_schemas';

const SECURITY_RULE_CONTENT_TYPE = 'security-rule';
const WRITE_BATCH_SIZE = 200;
const FETCH_CONCURRENCY = 20;

export interface SyncParams {
  reader: BucketReader;
  channel: string;
  stackVersion: string;
  /** The last event sequence number applied by a previous sync, 0 when never synced. */
  lastAppliedSeq: number;
  savedObjectsRepository: ISavedObjectsRepository;
  logger: Logger;
  now?: Date;
}

export interface SyncResult {
  appliedSeq: number;
  /** Number of prebuilt rule assets actually written to Elasticsearch. */
  written: number;
  revoked: number;
  skipped: number;
}

/**
 * Applies new events from a prebuilt rules bucket channel to the `security-rule` saved objects.
 * Verifies hashes of every fetched file, head freshness and rollback protection. Signatures are not verified yet.
 */
export async function syncPrebuiltRulesFromObjectStorage(params: SyncParams): Promise<SyncResult> {
  const { channel, lastAppliedSeq, logger } = params;
  const startedAt = performance.now();
  const reader = createMeteredReader(params.reader);

  logger.debug(
    `Syncing channel [${channel}] for stack ${params.stackVersion}, last applied seq ${lastAppliedSeq}`
  );

  const head = await fetchHead(reader, channel, params.now ?? new Date());
  const meteredParams: SyncParams = { ...params, reader };

  logger.debug(
    `Fetched head of channel [${channel}]: seq ${head.seq}, snapshot seq ${
      head.snapshot?.seq ?? 'none'
    }, ${head.log.length} log segment(s), expires at ${head.expires_at}`
  );

  if (head.seq < lastAppliedSeq) {
    throw new Error(
      `Channel [${channel}] head seq ${head.seq} is lower than last applied seq ${lastAppliedSeq}`
    );
  }

  if (head.seq === lastAppliedSeq) {
    logger.debug(`Channel [${channel}] is up to date at seq ${head.seq}`);

    return { appliedSeq: head.seq, written: 0, revoked: 0, skipped: 0 };
  }

  const result: SyncResult = { appliedSeq: lastAppliedSeq, written: 0, revoked: 0, skipped: 0 };
  const snapshotSeq = head.snapshot?.seq ?? 0;
  let appliedSeq = lastAppliedSeq;

  if (head.snapshot && lastAppliedSeq < snapshotSeq) {
    logger.debug(`Applying snapshot at seq ${snapshotSeq}`);
    await applySnapshot(meteredParams, head.snapshot, result);
    appliedSeq = snapshotSeq;
  }

  await applySegments(meteredParams, head, appliedSeq, result);
  result.appliedSeq = head.seq;

  const tookMs = Math.round(performance.now() - startedAt);

  logger.info(
    `Channel [${channel}] synced from ${reader.source} to seq ${head.seq}: created ${result.written}, deleted ${result.revoked}, skipped ${result.skipped}; took ${formatDuration(tookMs)}, fetched ${reader.stats.files} file(s) / ${formatBytes(reader.stats.bytes)}`
  );

  return result;
}

/** Picks `<major>.<minor>` channel for stack deployments and `main` for serverless. */
export function resolveChannel({
  configuredChannel,
  stackVersion,
  isServerless,
}: {
  configuredChannel?: string;
  stackVersion: string;
  isServerless: boolean;
}): string {
  if (configuredChannel) {
    return configuredChannel;
  }

  const parsed = semver.coerce(stackVersion);

  if (isServerless || !parsed) {
    return 'main';
  }

  return `${parsed.major}.${parsed.minor}`;
}

async function fetchHead(reader: BucketReader, channel: string, now: Date): Promise<BucketHead> {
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

async function applySnapshot(
  params: SyncParams,
  snapshot: NonNullable<BucketHead['snapshot']>,
  result: SyncResult
): Promise<void> {
  const { reader, channel, stackVersion } = params;
  const dir = `v1/channels/${channel}/snapshots/${snapshot.seq}`;
  const manifestBytes = await readVerified(reader, `${dir}/manifest.json`, snapshot.manifest);
  const manifest: BucketManifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));

  for (const pack of manifest.packs) {
    params.logger.debug(`Applying snapshot pack ${pack.name} (${pack.count} entries)`);

    const packBytes = await readVerified(reader, `${dir}/${pack.name}`, pack.hash, pack.size);
    const lines = gunzipSync(packBytes).toString('utf8').split('\n').filter(Boolean);
    const entries: BucketPackEntry[] = lines.map((line) => packEntrySchema.parse(JSON.parse(line)));
    const matching = entries.filter(({ event }) => matchesStack(event, stackVersion));

    result.skipped += entries.length - matching.length;

    for (const batch of chunk(matching, WRITE_BATCH_SIZE)) {
      await writeObjects(
        params.savedObjectsRepository,
        batch.map(({ event, body }) => ({ event, body })),
        result
      );
    }
  }
}

async function applySegments(
  params: SyncParams,
  head: BucketHead,
  fromSeq: number,
  result: SyncResult
): Promise<void> {
  const { reader, channel, stackVersion } = params;
  const pending = head.log.filter((ref) => ref.last_seq > fromSeq);

  if (pending.length === 0) {
    if (head.seq > fromSeq) {
      throw new Error(
        `Channel [${channel}] head seq ${head.seq} has no log segments past ${fromSeq}`
      );
    }

    return;
  }

  if (pending[0].first_seq > fromSeq + 1) {
    throw new Error(
      `Channel [${channel}] log has a gap: need seq ${fromSeq + 1}, first segment starts at ${pending[0].first_seq}`
    );
  }

  let previousRef: string | null = null;

  for (const ref of pending) {
    const path = `v1/channels/${channel}/log/${ref.first_seq}-${ref.last_seq}.json`;
    const bytes = await readVerified(reader, path, ref.hash, ref.size);
    const segment: BucketSegment = segmentSchema.parse(JSON.parse(bytes.toString('utf8')));

    if (previousRef && segment.prev !== previousRef) {
      throw new Error(`Log segment ${path} breaks the hash chain`);
    }

    previousRef = ref.hash;

    params.logger.debug(`Applying log segment ${path} (${segment.events.length} events)`);

    const fresh = segment.events.filter((event) => event.seq > fromSeq);
    const applicable = fresh.filter((event) => matchesStack(event, stackVersion));

    result.skipped += fresh.length - applicable.length;

    for (const batch of chunk(applicable, WRITE_BATCH_SIZE)) {
      const withBodies = await mapWithConcurrency(batch, FETCH_CONCURRENCY, async (event) => ({
        event,
        body: event.op === 'revoke' ? null : await fetchObject(reader, event),
      }));

      await writeObjects(params.savedObjectsRepository, withBodies, result);
    }
  }
}

async function fetchObject(reader: BucketReader, event: BucketEvent): Promise<BucketObjectBody> {
  const bytes = await readVerified(reader, objectPath(event.hash), event.hash, event.size);

  return objectBodySchema.parse(JSON.parse(bytes.toString('utf8')));
}

async function writeObjects(
  repository: ISavedObjectsRepository,
  items: Array<{ event: BucketEvent; body: BucketObjectBody | null }>,
  result: SyncResult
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

async function readVerified(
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

function matchesStack(event: BucketEvent, stackVersion: string): boolean {
  const current = semver.coerce(stackVersion);
  const { stack } = event;

  if (!stack || !current) {
    return true;
  }

  const min = stack.min ? semver.coerce(stack.min) : null;
  const max = stack.max ? semver.coerce(stack.max) : null;

  return (!min || semver.gte(current, min)) && (!max || semver.lte(current, max));
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

async function mapWithConcurrency<T, R>(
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

interface MeteredBucketReader extends BucketReader {
  stats: { files: number; bytes: number };
}

function createMeteredReader(reader: BucketReader): MeteredBucketReader {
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

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes}B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
