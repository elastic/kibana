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
import type { BucketReader } from './bucket_reader';
import type { MemoryPeakDeltas, MemorySampler } from './bucket_utils';
import type {
  BucketEvent,
  BucketHead,
  BucketManifest,
  BucketPackEntry,
  BucketSegment,
} from './bucket_schemas';
import { manifestSchema, packEntrySchema, segmentSchema } from './bucket_schemas';
import {
  FETCH_CONCURRENCY,
  WRITE_BATCH_SIZE,
  chunk,
  createMemorySampler,
  createMeteredReader,
  fetchHead,
  fetchObject,
  formatBytes,
  formatDuration,
  formatMemoryPeak,
  mapWithConcurrency,
  readVerified,
  writeObjects,
} from './bucket_utils';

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

interface ApplyParams extends SyncParams {
  memorySampler: MemorySampler;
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
  const memorySampler = createMemorySampler();
  const applyParams: ApplyParams = { ...meteredParams, memorySampler };
  let appliedSeq = lastAppliedSeq;
  let memoryPeak: MemoryPeakDeltas;

  try {
    if (head.snapshot && lastAppliedSeq < snapshotSeq) {
      logger.debug(`Applying snapshot at seq ${snapshotSeq}`);
      await applySnapshot(applyParams, head.snapshot, result);
      appliedSeq = snapshotSeq;
    }

    await applySegments(applyParams, head, appliedSeq, result);
  } finally {
    memoryPeak = memorySampler.stop();
  }

  result.appliedSeq = head.seq;

  const tookMs = Math.round(performance.now() - startedAt);

  logger.info(
    `Channel [${channel}] synced from ${reader.source} to seq ${head.seq}: created ${result.written}, deleted ${result.revoked}, skipped ${result.skipped}; took ${formatDuration(tookMs)}, fetched ${reader.stats.files} file(s) / ${formatBytes(reader.stats.bytes)}, ${formatMemoryPeak(memoryPeak)}`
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

async function applySnapshot(
  params: ApplyParams,
  snapshot: NonNullable<BucketHead['snapshot']>,
  result: SyncResult
): Promise<void> {
  const { reader, channel, stackVersion, memorySampler } = params;
  const dir = `v1/channels/${channel}/snapshots/${snapshot.seq}`;
  const manifestBytes = await readVerified(reader, `${dir}/manifest.json`, snapshot.manifest);
  const manifest: BucketManifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));

  for (const pack of manifest.packs) {
    params.logger.debug(`Applying snapshot pack ${pack.name} (${pack.count} entries)`);

    const packBytes = await readVerified(reader, `${dir}/${pack.name}`, pack.hash, pack.size);
    const lines = gunzipSync(packBytes).toString('utf8').split('\n').filter(Boolean);

    memorySampler.sample();

    const entries: BucketPackEntry[] = lines.map((line) => packEntrySchema.parse(JSON.parse(line)));

    memorySampler.sample();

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
  params: ApplyParams,
  head: BucketHead,
  fromSeq: number,
  result: SyncResult
): Promise<void> {
  const { reader, channel, stackVersion, memorySampler } = params;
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

    memorySampler.sample();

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

      memorySampler.sample();

      await writeObjects(params.savedObjectsRepository, withBodies, result);
    }
  }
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
