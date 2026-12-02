/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gunzipSync } from 'zlib';
import type { Logger } from '@kbn/core/server';
import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import type { BucketReader } from './bucket_reader';
import type {
  BucketEvent,
  BucketHead,
  BucketManifest,
  BucketObjectBody,
  BucketPackEntry,
  BucketSegment,
} from './bucket_schemas';
import { manifestSchema, packEntrySchema, segmentSchema } from './bucket_schemas';
import type { RuleVersionRef } from './find_missing_base_versions';
import {
  FETCH_CONCURRENCY,
  SECURITY_RULE_CONTENT_TYPE,
  WRITE_BATCH_SIZE,
  chunk,
  createMeteredReader,
  fetchHead,
  fetchObject,
  formatBytes,
  formatDuration,
  mapWithConcurrency,
  readVerified,
  writeObjects,
} from './bucket_utils';

export interface SyncMissingBaseVersionsParams {
  reader: BucketReader;
  channel: string;
  /** Installed rule versions which have no stored prebuilt rule asset. */
  missing: RuleVersionRef[];
  /** Max number of versions fetched and written in one run. */
  limit: number;
  savedObjectsRepository: ISavedObjectsRepository;
  logger: Logger;
  now?: Date;
  /**
   * Result of the previous complete scan. When the channel head and the number of missing versions
   * are the same, nothing new can be resolved, so the channel history is not scanned again.
   */
  previousScan?: { headSeq: number; unresolvableCount: number };
}

export interface SyncMissingBaseVersionsResult {
  /** Head seq of the channel the scan was performed against. */
  headSeq: number;
  written: number;
  /** Versions found in the bucket but not fetched because of the per run limit. */
  deferred: number;
  /** Versions which are not published in the channel (or were revoked). */
  unresolvable: number;
}

interface Candidate {
  event: BucketEvent;
  body?: BucketObjectBody;
}

/**
 * Fetches rule versions that are missing in saved objects from the channel history and stores them.
 * Unlike the regular sync it ignores the stack ranges of events: base versions are usually older
 * than the range supported by the current stack.
 */
export async function syncMissingBaseVersionsFromObjectStorage(
  params: SyncMissingBaseVersionsParams
): Promise<SyncMissingBaseVersionsResult> {
  const { channel, missing, limit, logger, savedObjectsRepository } = params;
  const startedAt = performance.now();
  const reader = createMeteredReader(params.reader);
  const head = await fetchHead(reader, channel, params.now ?? new Date());

  if (
    params.previousScan?.headSeq === head.seq &&
    params.previousScan.unresolvableCount === missing.length
  ) {
    logger.debug(`Channel [${channel}] is unchanged and ${missing.length} version(s) unresolvable`);

    return { headSeq: head.seq, written: 0, deferred: 0, unresolvable: missing.length };
  }

  const wanted = new Set(missing.map(toKey));
  const found = new Map<string, Candidate | null>();

  await collectFromSegments(reader, head, wanted, found);

  if ([...wanted].some((key) => !found.has(key))) {
    await collectFromSnapshot(reader, head, wanted, found, logger);
  }

  const available = [...found.values()].filter(
    (candidate): candidate is Candidate => candidate !== null
  );
  const selected = available.slice(0, limit);
  const counters = { written: 0, revoked: 0, skipped: 0 };

  for (const batch of chunk(selected, WRITE_BATCH_SIZE)) {
    const withBodies = await mapWithConcurrency(batch, FETCH_CONCURRENCY, async (candidate) => ({
      event: candidate.event,
      body: candidate.body ?? (await fetchObject(reader, candidate.event)),
    }));

    await writeObjects(savedObjectsRepository, withBodies, counters);
  }

  const result: SyncMissingBaseVersionsResult = {
    headSeq: head.seq,
    written: counters.written,
    deferred: available.length - selected.length,
    unresolvable: missing.length - available.length,
  };
  const tookMs = Math.round(performance.now() - startedAt);

  logger.info(
    `Channel [${channel}] base versions from ${reader.source}: ${missing.length} missing, created ${result.written}, deferred ${result.deferred}, not in channel ${result.unresolvable}; took ${formatDuration(tookMs)}, fetched ${reader.stats.files} file(s) / ${formatBytes(reader.stats.bytes)}`
  );

  return result;
}

async function collectFromSegments(
  reader: BucketReader,
  head: BucketHead,
  wanted: Set<string>,
  found: Map<string, Candidate | null>
): Promise<void> {
  const { channel } = head;
  let previousRef: string | null = null;

  for (const ref of head.log) {
    const path = `v1/channels/${channel}/log/${ref.first_seq}-${ref.last_seq}.json`;
    const bytes = await readVerified(reader, path, ref.hash, ref.size);
    const segment: BucketSegment = segmentSchema.parse(JSON.parse(bytes.toString('utf8')));

    if (previousRef && segment.prev !== previousRef) {
      throw new Error(`Log segment ${path} breaks the hash chain`);
    }

    previousRef = ref.hash;

    for (const event of segment.events) {
      const key = toKey({ ruleId: event.item_id, version: event.version });

      if (event.content_type === SECURITY_RULE_CONTENT_TYPE && wanted.has(key)) {
        // events are ordered by seq, so the latest one wins
        found.set(key, event.op === 'revoke' ? null : { event });
      }
    }
  }
}

async function collectFromSnapshot(
  reader: BucketReader,
  head: BucketHead,
  wanted: Set<string>,
  found: Map<string, Candidate | null>,
  logger: Logger
): Promise<void> {
  if (!head.snapshot) {
    return;
  }

  const dir = `v1/channels/${head.channel}/snapshots/${head.snapshot.seq}`;
  const manifestBytes = await readVerified(reader, `${dir}/manifest.json`, head.snapshot.manifest);
  const manifest: BucketManifest = manifestSchema.parse(JSON.parse(manifestBytes.toString('utf8')));

  for (const pack of manifest.packs) {
    logger.debug(`Scanning snapshot pack ${pack.name} for missing base versions`);

    const packBytes = await readVerified(reader, `${dir}/${pack.name}`, pack.hash, pack.size);
    const lines = gunzipSync(packBytes).toString('utf8').split('\n').filter(Boolean);

    for (const line of lines) {
      const { event, body }: BucketPackEntry = packEntrySchema.parse(JSON.parse(line));
      const key = toKey({ ruleId: event.item_id, version: event.version });

      // the log is newer than the snapshot, so it takes precedence
      if (event.content_type === SECURITY_RULE_CONTENT_TYPE && wanted.has(key) && !found.has(key)) {
        found.set(key, event.op === 'revoke' ? null : { event, body });
      }
    }
  }
}

function toKey({ ruleId, version }: RuleVersionRef): string {
  return `${ruleId}_${version}`;
}
