/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ContentSource, Revision } from '../content_source';
import type { LibraryDefinition } from '../library_definition';
import type { AssetsWriteClient } from './batch_writer';
import { createBatchWriter } from './batch_writer';
import type { SyncStats } from './sync_library';
import { formatStats } from './sync_library';

export interface RuleVersionRef {
  ruleId: string;
  version: number;
}

export interface BackfillDeps {
  savedObjectsClient: AssetsWriteClient;
  withLock: <T>(lockId: string, callback: () => Promise<T>) => Promise<T>;
  logger: Logger;
}

export interface BackfillResult {
  revision: Revision;
  written: number;
  stats: SyncStats;
  /** Requested versions the library does not have. */
  unresolved: RuleVersionRef[];
}

/**
 * Writes the requested rule versions from the library's full content, regardless of whether they
 * are current or only in history. It never moves the library's sync state and never deletes: it
 * fills holes (base versions of installed rules) that incremental syncing leaves behind.
 *
 * The static source has no random access, so this reads the library as a cold start would.
 */
export async function backfillVersions(
  definition: LibraryDefinition,
  source: ContentSource,
  wanted: RuleVersionRef[],
  deps: BackfillDeps
): Promise<BackfillResult> {
  const remaining = new Set(wanted.map(toKey));
  const startedAt = performance.now();

  return deps.withLock(`prebuilt-rules-sync:${definition.id}`, async () => {
    const head = await source.head();
    const writer = createBatchWriter(deps.savedObjectsClient);

    for await (const change of source.diff(undefined, head)) {
      if (change.type === 'upsert' && remaining.has(toKey(change))) {
        remaining.delete(toKey(change));
        await writer.add(change);
      }
    }

    await writer.flush();

    const unresolved = wanted.filter((ref) => remaining.has(toKey(ref)));

    const { requests, bytes } = source.stats();
    const stats: SyncStats = {
      durationMs: Math.round(performance.now() - startedAt),
      sourceRequests: requests,
      sourceBytes: bytes,
      writeRequests: writer.requests,
    };

    deps.logger.debug(
      `Backfilled ${writer.upserted} versions of library "${definition.id}", ${unresolved.length} not in the library (${formatStats(stats)})`
    );

    return { revision: head, written: writer.upserted, unresolved, stats };
  });
}

function toKey({ ruleId, version }: RuleVersionRef): string {
  return `${ruleId}_${version}`;
}
