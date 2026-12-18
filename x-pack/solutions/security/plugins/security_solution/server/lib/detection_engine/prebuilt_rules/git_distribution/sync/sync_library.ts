/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { AssetsWriteClient } from './batch_writer';
import { createBatchWriter } from './batch_writer';
import type { ContentSource, FeedLinks, Revision } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import type { LibrarySyncStateStore } from './sync_state';
import type { TransferStats } from '../shared/transfer_stats';

export interface SyncDeps {
  savedObjectsClient: AssetsWriteClient;
  stateStore: LibrarySyncStateStore;
  /** Cluster-wide mutual exclusion. */
  withLock: <T>(lockId: string, callback: () => Promise<T>) => Promise<T>;
  logger: Logger;
  now?: () => Date;
}

export interface SyncResult {
  status: 'synced' | 'up_to_date';
  revision: Revision;
  upserted: number;
  deleted: number;
  stats: SyncStats;
}

export interface SyncStats {
  durationMs: number;
  /** HTTP requests made to the content source. */
  sourceRequests: number;
  /** Bytes received from the content source. */
  sourceBytes: number;
  /** Saved objects bulk requests made to write the changes. */
  writeRequests: number;
  /** The same source transfer split by where it was read from: the bundles, the git repo. */
  bySource: TransferStats['bySource'];
}

/**
 * Brings the `security-rule` assets of one library to the head of its content source.
 *
 * Writes are idempotent (deterministic ids, overwrite), so an interrupted sync is resumed by
 * diffing again from the stored revision. The stored revision moves only after every change of
 * the diff is durable.
 */
export async function syncLibrary(
  definition: LibraryDefinition,
  source: ContentSource,
  deps: SyncDeps
): Promise<SyncResult> {
  const { logger, stateStore } = deps;
  const now = deps.now ?? (() => new Date());
  const startedAt = performance.now();

  return deps.withLock(`prebuilt-rules-sync:${definition.id}`, async () => {
    const state = await stateStore.read(definition.id);
    const head = await source.head();

    if (state?.revisionId === head.id) {
      logger.debug(`Library "${definition.id}" is up to date at seq ${head.seq}`);

      if (head.links && !isSameLinks(state.links, head.links)) {
        await stateStore.write({ ...state, links: head.links });
      }

      return {
        status: 'up_to_date',
        revision: head,
        upserted: 0,
        deleted: 0,
        stats: collectStats(source, startedAt, 0),
      };
    }

    const from = state && { id: state.revisionId, seq: state.seq };
    const writer = createBatchWriter(deps.savedObjectsClient);

    try {
      logger.info(
        `Syncing library "${definition.id}" from seq ${from?.seq ?? 'start'} to seq ${head.seq}`
      );

      for await (const change of source.diff(from, head)) {
        await writer.add(change);
      }

      await writer.flush();
    } catch (error) {
      logger.error(`Syncing library "${definition.id}" failed: ${error.message}`);

      if (state) {
        await stateStore.write({ ...state, status: 'failed', error: error.message });
      }

      throw error;
    }

    await stateStore.write({
      libraryId: definition.id,
      revisionId: head.id,
      seq: head.seq,
      syncedAt: now().toISOString(),
      status: 'synced',
      links: head.links,
    });

    return {
      status: 'synced',
      revision: head,
      upserted: writer.upserted,
      deleted: writer.deleted,
      stats: collectStats(source, startedAt, writer.requests),
    };
  });
}

export function collectStats(
  source: ContentSource,
  startedAt: number,
  writeRequests: number
): SyncStats {
  const { requests, bytes, bySource } = source.stats();

  return {
    durationMs: Math.round(performance.now() - startedAt),
    sourceRequests: requests,
    sourceBytes: bytes,
    writeRequests,
    bySource,
  };
}

export function formatStats(stats: SyncStats): string {
  const { durationMs, sourceRequests, sourceBytes, writeRequests, bySource } = stats;
  const breakdown = Object.entries(bySource)
    .map(
      ([kind, { requests, bytes }]) =>
        `${kind === 'repo' ? 'git repo' : 'git bundles'}: ${requests} requests, ${formatBytes(bytes)}`
    )
    .join('; ');

  return `${durationMs} ms, ${sourceRequests} source requests, ${formatBytes(
    sourceBytes
  )} downloaded${breakdown ? ` (${breakdown})` : ''}, ${writeRequests} write requests`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isSameLinks(a: FeedLinks | undefined, b: FeedLinks): boolean {
  return a?.bundlesUrl === b.bundlesUrl && a?.repoUrl === b.repoUrl;
}
