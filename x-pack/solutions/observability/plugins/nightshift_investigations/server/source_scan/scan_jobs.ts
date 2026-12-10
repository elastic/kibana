/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { Logger } from '@kbn/core/server';
import { scanLearnedInLabel, type LearnedIn } from '../../common/learned_in';
import {
  DATA_SCAN_SOURCE,
  EMPTY_SCAN_COUNTS,
  SCAN_HEARTBEAT_MS,
  SCAN_RECENT_FAILURE_MS,
  effectiveScanStatus,
  type ConnectorScans,
  type ListScansResponse,
  type ScanCounts,
  type ScanFeedResponse,
  type ScanSource,
  type SourceScanStatus,
} from '../../common/source_scan';
import { createScanFeed, type ScanFeed, type ScanFeedInput } from './scan_feed';
import type { ScanStatusStore } from './scan_status_store';

/** A scan that runs longer than this is stopped and reported as failed. */
export const DEFAULT_SCAN_TIMEOUT_MS = 15 * 60 * 1000;
/** A finished scan stays in memory this long (the saved status is the record after that). */
export const DEFAULT_SCAN_RETENTION_MS = 60 * 60 * 1000;
/** Progress is saved at most this often; the heartbeat and the end are saved at once. */
export const DEFAULT_STATUS_WRITE_INTERVAL_MS = 5 * 1000;

/**
 * A running scan whose live map was being read and then nobody read it for this long is orphaned
 * (the page was closed): it stops itself, so it does not burn tokens for no one.
 */
export const DEFAULT_ORPHAN_AFTER_MS = 5 * 60 * 1000;

const STOPPED_ERROR = 'Stopped before it finished.';
const ORPHANED_ERROR = 'Stopped: nobody was watching it. Run it again to continue.';

/** What a runner reports while it works; the status shows it to whoever polls. */
export interface ScanProgress {
  scanId: string;
  source: ScanSource;
  /** What every write of this scan carries as Learned in. */
  learnedIn: LearnedIn;
  /** Replaces the counts given (not the ones left out). */
  update: (counts: Partial<ScanCounts>) => void;
  /** A cap or time limit stopped the scan short. */
  markTruncated: () => void;
  /** One short line about something left out. */
  note: (text: string) => void;
  /** Something the scan added or saw, for the live map. */
  feed: (node: ScanFeedInput) => void;
  /** A wiki entry the scan wrote; each entry counts once, as new if the scan created it. */
  wikiEntry: (pageId: string, change: 'created' | 'updated') => void;
  /** Set when the scan was stopped (a person, or the time limit): a runner should stop reading. */
  signal: AbortSignal;
}

export type ScanRunner = (progress: ScanProgress) => Promise<void>;

/** Credentials never belong in a status, even by accident in an upstream error message. */
const scrub = (text: string) =>
  text
    .replace(/(Bearer|Token token=|Basic|ApiKey)\s*\S+/gi, '$1 [hidden]')
    .replace(/\/\/[^\s/:@]+:[^\s/@]+@/g, '//[hidden]@')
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
   * Starts a scan in the background and returns once its first status is saved. One scan runs per
   * connector per space: while one is running (here, or on another node with a fresh heartbeat),
   * the call returns it instead of starting another. A saved running scan with a stale heartbeat
   * is saved as interrupted first.
   */
  start: (input: {
    spaceId: string;
    source: ScanSource;
    connectorId: string;
    connectorName?: string;
    store: ScanStatusStore;
    run: ScanRunner;
  }) => Promise<{ status: SourceScanStatus; started: boolean }>;
  /** Stops a scan running in this process. Undefined when none with that id runs here. */
  stop: (spaceId: string, scanId: string) => SourceScanStatus | undefined;
  /** One scan, as this process knows it or as saved. */
  getScan: (
    spaceId: string,
    store: ScanStatusStore,
    scanId: string
  ) => Promise<SourceScanStatus | undefined>;
  /** The latest scan of any connector of the source. */
  latestForSource: (
    spaceId: string,
    store: ScanStatusStore,
    source: ScanSource
  ) => Promise<SourceScanStatus | undefined>;
  /** Every connector's scans in the space. */
  list: (spaceId: string, store: ScanStatusStore) => Promise<ListScansResponse>;
  /** What the scans added since the cursor, for the live map. */
  readFeed: (input: {
    spaceId: string;
    store: ScanStatusStore;
    scanIds: string[];
    since?: string;
    limit?: number;
  }) => Promise<ScanFeedResponse>;
}

interface LiveScan {
  spaceId: string;
  status: SourceScanStatus;
  controller: AbortController;
  finishedAt?: number;
  /** When the live map last read this scan's feed; unset if it never did. */
  lastReadAt?: number;
  /** Ends the scan (once) and saves the final status. */
  end: (state: 'done' | 'failed' | 'stopped', error?: string) => void;
}

const copy = (status: SourceScanStatus): SourceScanStatus => ({
  ...status,
  counts: { ...status.counts },
  ...(status.notes ? { notes: [...status.notes] } : {}),
});

/** Saved scans of older versions lack the newer counts. */
const withCounts = (status: SourceScanStatus): SourceScanStatus => ({
  ...status,
  counts: { ...EMPTY_SCAN_COUNTS, ...status.counts },
});

export const createScanJobManager = ({
  logger,
  now = () => new Date(),
  newId = randomUUID,
  timeoutMs = DEFAULT_SCAN_TIMEOUT_MS,
  retentionMs = DEFAULT_SCAN_RETENTION_MS,
  heartbeatMs = SCAN_HEARTBEAT_MS,
  orphanAfterMs = DEFAULT_ORPHAN_AFTER_MS,
  writeIntervalMs = DEFAULT_STATUS_WRITE_INTERVAL_MS,
  feed = createScanFeed({ now: () => now().getTime() }),
}: {
  logger?: Logger;
  now?: () => Date;
  newId?: () => string;
  timeoutMs?: number;
  retentionMs?: number;
  heartbeatMs?: number;
  orphanAfterMs?: number;
  writeIntervalMs?: number;
  feed?: ScanFeed;
} = {}): ScanJobManager => {
  /** Scans this process runs or ran recently, by scan id. */
  const live = new Map<string, LiveScan>();
  /** Starts in flight, so two clicks at once start one scan. */
  const starting = new Map<string, Promise<{ status: SourceScanStatus; started: boolean }>>();

  const prune = () => {
    for (const [scanId, scan] of live) {
      if (scan.finishedAt !== undefined && now().getTime() - scan.finishedAt > retentionMs) {
        live.delete(scanId);
      }
    }
  };

  const runningHere = (spaceId: string, source: ScanSource, connectorId: string) =>
    [...live.values()].find(
      ({ spaceId: space, status }) =>
        space === spaceId &&
        status.state === 'running' &&
        status.source === source &&
        status.connector_id === connectorId
    );

  /** A saved status, replaced by this process's own when it runs or ran the scan. */
  const resolve = (spaceId: string, saved: SourceScanStatus): SourceScanStatus => {
    const mine = live.get(saved.scan_id);
    return mine && mine.spaceId === spaceId
      ? copy(mine.status)
      : effectiveScanStatus(withCounts(saved), now());
  };

  const begin = async ({
    spaceId,
    source,
    connectorId,
    connectorName,
    store,
    run,
  }: Parameters<ScanJobManager['start']>[0]) => {
    const here = runningHere(spaceId, source, connectorId);
    if (here) {
      return { status: copy(here.status), started: false };
    }
    const saved = (await store.get(source, connectorId))?.scans[0];
    if (saved?.state === 'running' && !live.has(saved.scan_id)) {
      const seen = effectiveScanStatus(saved, now());
      if (seen.state === 'running') {
        // Another node runs it and is alive.
        return { status: withCounts(seen), started: false };
      }
      await store.save(seen);
    }

    const startedAt = now();
    const name = connectorName?.trim() || undefined;
    const status: SourceScanStatus = {
      scan_id: newId(),
      source,
      connector_id: connectorId,
      ...(name ? { connector_name: name } : {}),
      // The data scan reads no connector: "Data scan · 9 Dec, 10:00:00".
      label: scanLearnedInLabel(source === DATA_SCAN_SOURCE ? 'Data' : (name ?? source), startedAt),
      state: 'running',
      counts: { ...EMPTY_SCAN_COUNTS },
      truncated: false,
      started_at: startedAt.toISOString(),
      heartbeat_at: startedAt.toISOString(),
    };
    await store.save(copy(status));

    // Saves are chained, so they land in order; each saves the status as it is when it runs, so
    // a burst of progress is one write.
    let chain: Promise<void> = Promise.resolve();
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = undefined;
      }
      chain = chain
        .then(() => store.save(copy(status)))
        .catch((error) => {
          logger?.warn(`Could not save the ${source} scan status: ${describeScanError(error)}`);
        });
      return chain;
    };
    const touch = () => {
      pendingTimer ??= setTimeout(flush, writeIntervalMs);
    };
    const heartbeat = setInterval(() => {
      // A scan someone was watching and nobody watches any more stops itself.
      if (
        scan.lastReadAt !== undefined &&
        !finished &&
        now().getTime() - scan.lastReadAt > orphanAfterMs
      ) {
        controller.abort();
        scan.end('stopped', ORPHANED_ERROR);
        return;
      }
      status.heartbeat_at = now().toISOString();
      void flush();
    }, heartbeatMs);

    const controller = new AbortController();
    let finished = false;
    const scan: LiveScan = {
      spaceId,
      status,
      controller,
      end: (state, error) => {
        if (finished) {
          return;
        }
        finished = true;
        clearInterval(heartbeat);
        clearTimeout(timer);
        status.state = state;
        status.finished_at = now().toISOString();
        status.heartbeat_at = status.finished_at;
        if (error) {
          status.error = error;
        }
        scan.finishedAt = now().getTime();
        feed.finish(status.scan_id);
        void flush();
      },
    };
    live.set(status.scan_id, scan);

    const wikiChanges = new Map<string, 'created' | 'updated'>();
    const learnedIn: LearnedIn = {
      kind: 'scan',
      id: status.scan_id,
      label: status.label!,
      at: status.started_at,
      // Which kind of scan wrote it, so the wiki can group by how knowledge was learned.
      source,
    };
    const progress: ScanProgress = {
      scanId: status.scan_id,
      source,
      learnedIn,
      update: (counts) => {
        if (!finished) {
          Object.assign(status.counts, counts);
          touch();
        }
      },
      markTruncated: () => {
        if (!status.truncated) {
          status.truncated = true;
          touch();
        }
      },
      note: (text) => {
        if (!finished && (status.notes?.length ?? 0) < 10) {
          const line = scrub(text).slice(0, 200);
          if (!status.notes?.includes(line)) {
            status.notes = [...(status.notes ?? []), line];
            touch();
          }
        }
      },
      feed: (node) => feed.add(status.scan_id, source, node),
      wikiEntry: (pageId, change) => {
        if (finished) {
          return;
        }
        if (wikiChanges.get(pageId) !== 'created') {
          wikiChanges.set(pageId, change);
        }
        const values = [...wikiChanges.values()];
        status.counts.wiki_entries_new = values.filter((c) => c === 'created').length;
        status.counts.wiki_entries_updated = values.length - status.counts.wiki_entries_new;
        touch();
      },
      signal: controller.signal,
    };
    const timer = setTimeout(() => {
      controller.abort();
      scan.end('failed', 'The scan took too long and was stopped. Run it again to continue.');
    }, timeoutMs);

    // Runs after the response: nothing awaits it, and every outcome ends in the status.
    void (async () => {
      try {
        await run(progress);
        scan.end(controller.signal.aborted ? 'stopped' : 'done');
      } catch (error) {
        if (controller.signal.aborted) {
          scan.end('stopped', STOPPED_ERROR);
        } else {
          logger?.warn(`${source} scan failed: ${describeScanError(error)}`);
          scan.end('failed', describeScanError(error));
        }
      }
    })();
    return { status: copy(status), started: true };
  };

  const list = async (spaceId: string, store: ScanStatusStore): Promise<ListScansResponse> => {
    prune();
    const connectors: ConnectorScans[] = (await store.list())
      .filter(({ scans }) => scans.length > 0)
      .map((saved) => {
        const [latest, ...history] = saved.scans.map((status) => resolve(spaceId, status));
        return {
          source: latest.source,
          connector_id: saved.connector_id,
          ...(saved.connector_name ? { connector_name: saved.connector_name } : {}),
          latest,
          history,
        };
      })
      .sort((a, b) => b.latest.started_at.localeCompare(a.latest.started_at));
    const at = now().getTime();
    return {
      connectors,
      any_running: connectors.some(({ latest }) => latest.state === 'running'),
      any_failed_recently: connectors.some(
        ({ latest }) =>
          (latest.state === 'failed' || latest.state === 'interrupted') &&
          at - Date.parse(latest.finished_at ?? latest.started_at) <= SCAN_RECENT_FAILURE_MS
      ),
    };
  };

  const getScan: ScanJobManager['getScan'] = async (spaceId, store, scanId) => {
    const mine = live.get(scanId);
    if (mine && mine.spaceId === spaceId) {
      return copy(mine.status);
    }
    for (const saved of await store.list()) {
      const found = saved.scans.find(({ scan_id: id }) => id === scanId);
      if (found) {
        return resolve(spaceId, found);
      }
    }
    return undefined;
  };

  return {
    start: (input) => {
      prune();
      const key = `${input.spaceId}:${input.source}:${input.connectorId}`;
      const pending = starting.get(key);
      if (pending) {
        return pending.then(({ status }) => ({ status, started: false }));
      }
      const started = begin(input).finally(() => starting.delete(key));
      starting.set(key, started);
      return started;
    },

    stop: (spaceId, scanId) => {
      const scan = live.get(scanId);
      if (!scan || scan.spaceId !== spaceId || scan.status.state !== 'running') {
        return undefined;
      }
      scan.controller.abort();
      scan.end('stopped', STOPPED_ERROR);
      return copy(scan.status);
    },

    getScan,

    latestForSource: async (spaceId, store, source) =>
      (await list(spaceId, store)).connectors.find((connector) => connector.source === source)
        ?.latest,

    list,

    readFeed: async ({ spaceId, store, scanIds, since, limit }) => {
      // A feed lives only in the process that ran the scan, and only for scans of this space.
      const mine = scanIds.filter((scanId) => live.get(scanId)?.spaceId === spaceId);
      for (const scanId of mine) {
        live.get(scanId)!.lastReadAt = now().getTime();
      }
      const page = feed.read({ scanIds: mine, since, limit });
      const scans = (
        await Promise.all(scanIds.map((scanId) => getScan(spaceId, store, scanId)))
      ).flatMap((status) =>
        status
          ? [
              {
                scan_id: status.scan_id,
                source: status.source,
                connector_id: status.connector_id,
                state: status.state,
                counts: status.counts,
                truncated: status.truncated,
              },
            ]
          : []
      );
      return { ...page, scans };
    },
  };
};
