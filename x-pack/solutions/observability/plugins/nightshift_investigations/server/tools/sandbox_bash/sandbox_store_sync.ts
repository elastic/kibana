/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { FileEntry, FileEntryAccessor } from '@kbn/agent-builder-server/runner';
import type { AuditedSandboxSession } from '../../sandbox_audit';

const TOOL_CALLS_MOUNT = '/tool_calls';
const SKILLS_MOUNT = '/skills';
/** Keep each WriteFiles gRPC batch comfortably below the 4 MB default gRPC message limit. */
const MAX_BATCH_BYTES = 2 * 1024 * 1024;
/** Skip individual files larger than a single batch so one huge blob cannot block bash execution. */
const MAX_SINGLE_FILE_BYTES = MAX_BATCH_BYTES;

interface MaterializedState {
  generation: number;
  paths: Set<string>;
}

interface StoreFileToWrite {
  path: string;
  content: Buffer;
}

const entryToBuffer = (entry: FileEntry): Buffer => {
  const text = entry.content.plain_text ?? JSON.stringify(entry.content.raw, undefined, 2);
  return Buffer.from(text, 'utf8');
};

const collectStoreFiles = async (
  store: FileEntryAccessor | undefined,
  mountRoot: string,
  dirPath = '/'
): Promise<StoreFileToWrite[]> => {
  if (!store) return [];
  let entries;
  try {
    entries = await store.listEntries(dirPath);
  } catch {
    return [];
  }

  const files: StoreFileToWrite[] = [];
  for (const entry of entries) {
    if (entry.type === 'dir') {
      const nested = await collectStoreFiles(store, mountRoot, entry.path);
      files.push(...nested);
    } else {
      const relPath = entry.path.startsWith('/') ? entry.path : `/${entry.path}`;
      files.push({
        path: `${mountRoot}${relPath}`,
        content: entryToBuffer(entry),
      });
    }
  }
  return files;
};

/**
 * Lazily materializes unmaterialized `/tool_calls` and `/skills` entries from Agent Builder's
 * in-memory stores into the remote gVisor sandbox pod right before `RunCommand` executes.
 *
 * - Append-only delta: tracks already-written paths per pod session and generation, so turns with
 *   no new tool results issue 0 RPCs.
 * - Automatic eviction recovery: clears tracked paths when `session.generation` advances or
 *   `forceReset` / `session.isReset` is true.
 * - Best-effort: if the remote sandbox rejects a path (e.g. an older `sandbox-service` image that
 *   does not yet allow `/tool_calls` or `/skills`), logs a warning without failing `RunCommand`.
 */
export const createSandboxStoreSync = ({ logger }: { logger: Logger }) => {
  const stateBySession = new WeakMap<object, MaterializedState>();

  return {
    async syncBeforeExec({
      session,
      resultStore,
      skillsStore,
      forceReset = false,
    }: {
      session: AuditedSandboxSession;
      resultStore?: FileEntryAccessor;
      skillsStore?: FileEntryAccessor;
      forceReset?: boolean;
    }): Promise<void> {
      const generation = session.generation ?? 0;
      let state = stateBySession.get(session.sessionKey);
      if (!state || forceReset || session.isReset || state.generation !== generation) {
        state = { generation, paths: new Set<string>() };
        stateBySession.set(session.sessionKey, state);
      }

      const [toolCallFiles, skillFiles] = await Promise.all([
        collectStoreFiles(resultStore, TOOL_CALLS_MOUNT),
        collectStoreFiles(skillsStore, SKILLS_MOUNT),
      ]);

      const delta = [...toolCallFiles, ...skillFiles].filter((file) => {
        if (state!.paths.has(file.path)) return false;
        if (file.content.length > MAX_SINGLE_FILE_BYTES) {
          logger.debug(
            `Skipping sandbox delta sync for oversized store file ${file.path} (${file.content.length} bytes)`
          );
          return false;
        }
        return true;
      });

      if (delta.length === 0) {
        return;
      }

      // Partition into bounded WriteFiles batches to stay safely below gRPC message limits.
      const batches: StoreFileToWrite[][] = [];
      let currentBatch: StoreFileToWrite[] = [];
      let currentBytes = 0;
      for (const file of delta) {
        if (currentBatch.length > 0 && currentBytes + file.content.length > MAX_BATCH_BYTES) {
          batches.push(currentBatch);
          currentBatch = [];
          currentBytes = 0;
        }
        currentBatch.push(file);
        currentBytes += file.content.length;
      }
      if (currentBatch.length > 0) {
        batches.push(currentBatch);
      }

      let failedCount = 0;
      for (const batch of batches) {
        try {
          const results = await session.writeFiles(batch);
          batch.forEach((file, i) => {
            if (results[i]?.success) {
              state!.paths.add(file.path);
            } else {
              failedCount++;
            }
          });
        } catch (err) {
          logger.warn(
            `Failed to delta-sync virtual store files to sandbox: ${err instanceof Error ? err.message : String(err)}`
          );
          return;
        }
      }

      if (failedCount > 0) {
        logger.warn(
          `Sandbox delta sync skipped ${failedCount} virtual store file(s) (ensure sandbox-service allows /tool_calls and /skills)`
        );
      }
    },
  };
};

export type SandboxStoreSync = ReturnType<typeof createSandboxStoreSync>;
