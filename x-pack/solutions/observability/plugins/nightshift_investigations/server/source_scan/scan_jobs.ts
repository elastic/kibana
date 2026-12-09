/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { Logger } from '@kbn/core/server';
import {
  EMPTY_SCAN_COUNTS,
  type ScanCounts,
  type ScanSource,
  type SourceScanStatus,
} from '../../common/source_scan';

/** A scan that runs longer than this is stopped and reported as failed. */
export const DEFAULT_SCAN_TIMEOUT_MS = 15 * 60 * 1000;
/** A finished scan's status is kept this long, then dropped on the next start or read. */
export const DEFAULT_SCAN_RETENTION_MS = 24 * 60 * 60 * 1000;

/** What a runner reports while it works; the status shows it to whoever polls. */
export interface ScanProgress {
  /** Replaces the counts given (not the ones left out). */
  update: (counts: Partial<ScanCounts>) => void;
  /** A cap or time limit stopped the scan short. */
  markTruncated: () => void;
  /** One short line about something left out. */
  note: (text: string) => void;
  /** Set when the scan was stopped (timeout): a runner should stop reading. */
  signal: AbortSignal;
}

export type ScanRunner = (progress: ScanProgress) => Promise<void>;

/** Credentials never belong in a status, even by accident in an upstream error message. */
const scrub = (text: string) =>
  text
    .replace(/(Bearer|Token token=|Basic)\s*\S+/gi, '$1 [hidden]')
    .replace(/\b(gh[pousr]_|github_pat_|glpat-|xox[abp]-)[A-Za-z0-9_-]+/g, '[hidden]');

/** A short reason a person can act on. */
export const describeScanError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /\b401\b|unauthori[sz]ed|bad credentials|invalid (api )?(key|token)|not authenticated/i.test(
      message
    )
  ) {
    return 'Check the API key: the source did not accept it.';
  }
  if (/\b403\b|forbidden|permission/i.test(message)) {
    return 'The API key cannot read this source. Check its permissions.';
  }
  if (/\b429\b|rate limit/i.test(message)) {
    return 'The source is rate limiting requests. Run the scan again in a few minutes.';
  }
  return scrub(message).slice(0, 300) || 'The scan failed.';
};

export interface ScanJobManager {
  /**
   * Starts a scan in the background and returns at once. One scan runs per source per space: while
   * one is running, the call returns it instead of starting another.
   */
  start: (input: { spaceId: string; source: ScanSource; connectorId: string; run: ScanRunner }) => {
    status: SourceScanStatus;
    started: boolean;
  };
  /** The latest scan of the source in the space, running or finished. */
  get: (spaceId: string, source: ScanSource) => SourceScanStatus | undefined;
}

export const createScanJobManager = ({
  logger,
  now = () => new Date(),
  newId = randomUUID,
  timeoutMs = DEFAULT_SCAN_TIMEOUT_MS,
  retentionMs = DEFAULT_SCAN_RETENTION_MS,
}: {
  logger?: Logger;
  now?: () => Date;
  newId?: () => string;
  timeoutMs?: number;
  retentionMs?: number;
} = {}): ScanJobManager => {
  // Only the latest scan per source and space is kept, so the map is as small as it can be.
  const latest = new Map<string, SourceScanStatus>();
  const keyOf = (spaceId: string, source: ScanSource) => `${spaceId}:${source}`;

  const prune = () => {
    for (const [key, status] of latest) {
      if (
        status.finished_at !== undefined &&
        now().getTime() - Date.parse(status.finished_at) > retentionMs
      ) {
        latest.delete(key);
      }
    }
  };

  const copy = (status: SourceScanStatus): SourceScanStatus => ({
    ...status,
    counts: { ...status.counts },
    ...(status.notes ? { notes: [...status.notes] } : {}),
  });

  return {
    start: ({ spaceId, source, connectorId, run }) => {
      prune();
      const key = keyOf(spaceId, source);
      const current = latest.get(key);
      if (current?.state === 'running') {
        return { status: copy(current), started: false };
      }
      const status: SourceScanStatus = {
        scan_id: newId(),
        source,
        connector_id: connectorId,
        state: 'running',
        counts: { ...EMPTY_SCAN_COUNTS },
        truncated: false,
        started_at: now().toISOString(),
      };
      latest.set(key, status);
      const controller = new AbortController();
      let finished = false;
      const finish = (state: 'done' | 'failed', error?: string) => {
        if (finished) {
          return;
        }
        finished = true;
        status.state = state;
        status.finished_at = now().toISOString();
        if (error) {
          status.error = error;
        }
      };
      const progress: ScanProgress = {
        update: (counts) => {
          if (!finished) {
            Object.assign(status.counts, counts);
          }
        },
        markTruncated: () => {
          status.truncated = true;
        },
        note: (text) => {
          if (!finished && (status.notes?.length ?? 0) < 10) {
            status.notes = [...(status.notes ?? []), scrub(text).slice(0, 200)];
          }
        },
        signal: controller.signal,
      };
      const timer = setTimeout(() => {
        controller.abort();
        finish('failed', 'The scan took too long and was stopped. Run it again to continue.');
      }, timeoutMs);
      // Runs after the response: nothing awaits it, and every outcome ends in the status.
      void (async () => {
        try {
          await run(progress);
          finish('done');
        } catch (error) {
          logger?.warn(`${source} scan failed: ${describeScanError(error)}`);
          finish('failed', describeScanError(error));
        } finally {
          clearTimeout(timer);
        }
      })();
      return { status: copy(status), started: true };
    },
    get: (spaceId, source) => {
      prune();
      const status = latest.get(keyOf(spaceId, source));
      return status ? copy(status) : undefined;
    },
  };
};
