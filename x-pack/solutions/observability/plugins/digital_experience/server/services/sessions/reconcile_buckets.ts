/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chunk } from 'lodash';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import type { BucketReconcileConfig, SessionsPlatform } from './sessions_platforms';
import { discoverWindowSources, type DiscoveredSources } from './source_streams';
import {
  changedSessionIds,
  countChangedSessions,
  lookbackStart,
  queryBucketEventCounts,
  queryEsql,
  sessionKeysOf,
  sessionsPerQuery,
  summarizeSessionIds,
  supplementSessionIdsOf,
} from './summarize_sessions';
import { toEsqlRows, type EsqlRow } from './summary_documents';
import {
  ESQL_MAX_ROWS,
  texts,
  type ChangedWindow,
  type RebuildWindow,
  type SessionEvents,
  type SummaryQuery,
} from './summary_queries';

const HOUR_MS = 60 * 60 * 1000;

export type BucketCounts = Record<string, number>;

export interface BucketReconcileState {
  bucketCounts?: BucketCounts;
  bucketTrackedFrom?: string | null;
  lastReconcileProbeAt?: string | null;
  /** When the recent probe last ran, finished or not. */
  lastRecentProbeAt?: string | null;
}

export interface DirtyBucket {
  startMs: number;
  actualCount: number;
}

export interface RawSessionCount {
  service: string;
  session: string;
  eventCount: number;
  replayStartCount: number;
}

export interface ExistingSessionCount {
  service: string;
  session: string;
  eventCount: number;
  hasReplay: boolean;
}

const iso = (timeMs: number): string => new Date(timeMs).toISOString();

/** Session ids that are already known, as the one range `summarizeSessionIds` takes. */
async function* singleRange(ids: string[]): AsyncGenerator<string[]> {
  yield ids;
}

const sessionPairKey = (service: string, session: string): string => `${service}\0${session}`;

/** Aligns a timestamp down to its bucket start, matching ES|QL `BUCKET(@timestamp, ...)`. */
export const floorToBucket = (timeMs: number, bucketMs: number): number =>
  Math.floor(timeMs / bucketMs) * bucketMs;

/** Adds per-bucket observed counts from a completed regular-pass window into the baseline. */
export const mergeBucketCounts = (
  base: BucketCounts | undefined,
  delta: BucketCounts
): BucketCounts => {
  const merged: BucketCounts = { ...base };
  for (const [key, count] of Object.entries(delta)) {
    if (count > 0) {
      merged[key] = (merged[key] ?? 0) + count;
    }
  }
  return merged;
};

/** Drops buckets older than `horizonFromMs` and zero counts so persisted task state stays bounded. */
export const pruneBucketCounts = (
  counts: BucketCounts | undefined,
  horizonFromMs: number
): BucketCounts => {
  const pruned: BucketCounts = {};
  if (!counts) {
    return pruned;
  }
  for (const [key, count] of Object.entries(counts)) {
    const startMs = Number(key);
    if (Number.isFinite(startMs) && startMs >= horizonFromMs && count > 0) {
      pruned[key] = count;
    }
  }
  return pruned;
};

/**
 * Finds sealed buckets in `[trackedFromMs, sealedToMs)` whose current event count exceeds the
 * baseline (late arrivals), oldest first, plus any buckets whose count shrank (e.g. ILM deletion).
 */
export const findDirtyBuckets = ({
  trackedFromMs,
  sealedToMs,
  bucketMs,
  baseline,
  actual,
}: {
  trackedFromMs: number;
  sealedToMs: number;
  bucketMs: number;
  baseline: BucketCounts;
  actual: BucketCounts;
}): { dirty: DirtyBucket[]; decayed: BucketCounts } => {
  const dirty: DirtyBucket[] = [];
  const decayed: BucketCounts = {};
  for (let startMs = trackedFromMs; startMs < sealedToMs; startMs += bucketMs) {
    const key = String(startMs);
    const actualCount = actual[key] ?? 0;
    const baseCount = baseline[key] ?? 0;
    if (actualCount > baseCount) {
      dirty.push({ startMs, actualCount });
    } else if (actualCount < baseCount) {
      decayed[key] = actualCount;
    }
  }
  return { dirty, decayed };
};

/**
 * Returns the unique session IDs in a dirty bucket that actually need rebuilding: sessions missing
 * from the summary index, or whose raw event count grew, or that gained a late replay start.
 * Using `>` avoids shrinking an existing summary if an old session straddled `rebuildFrom`.
 */
export const diffStaleSessionIds = ({
  rawCounts,
  existingCounts,
}: {
  rawCounts: readonly RawSessionCount[];
  existingCounts: readonly ExistingSessionCount[];
}): string[] => {
  const existingByPair = new Map<string, ExistingSessionCount>();
  for (const existing of existingCounts) {
    existingByPair.set(sessionPairKey(existing.service, existing.session), existing);
  }
  const stale = new Set<string>();
  for (const raw of rawCounts) {
    const existing = existingByPair.get(sessionPairKey(raw.service, raw.session));
    if (!existing) {
      // Sessions with only replay-start events have no start/end time and are not written.
      if (raw.eventCount > 0) {
        stale.add(raw.session);
      }
      continue;
    }
    // A late replay start alone rebuilds the session only when its events are all there, or the
    // rebuild would shrink the summary just to set `has_replay`.
    const lateReplay =
      raw.replayStartCount > 0 && !existing.hasReplay && raw.eventCount >= existing.eventCount;
    if (raw.eventCount > existing.eventCount || lateReplay) {
      stale.add(raw.session);
    }
  }
  return [...stale];
};

/** Columnar doc_values read of existing summary counts for a batch of candidate session IDs. */
export const existingSessionCountsQuery = (
  index: string,
  sessionIds: readonly string[],
  maxRows: number = ESQL_MAX_ROWS
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
FROM ${index}
| WHERE session.id IN (${texts(sessionIds)})
| KEEP service.name, session.id, event_count, has_replay
| LIMIT ${maxRows}`,
  params: [],
});

/** Lightweight raw per-session event counts over `rebuildWindow` (no FORK, no replay shards). */
export const rawSessionCountsQuery = (
  window: RebuildWindow,
  sessionIds: readonly string[],
  events: SessionEvents,
  maxRows: number = ESQL_MAX_ROWS,
  sources?: string
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('rebuild_from', 'changed_to', sources)}
  AND ${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})
| STATS event_count = COUNT(*)
  BY service = ${SOURCE_SERVICE_NAME_FIELD}, session = ${SOURCE_SESSION_ID_FIELD}
| LIMIT ${maxRows}`,
  params: [{ rebuild_from: window.rebuildFrom }, { changed_to: window.changedTo }],
});

/** Seeds bucket baselines across `[horizonFrom, checkpoint)` after a full rebuild or upgrade. */
export const seedBucketCounts = async ({
  platform,
  config,
  esClient,
  checkpointMs,
  now,
  signal,
  maxRows = ESQL_MAX_ROWS,
}: {
  platform: SessionsPlatform;
  config: BucketReconcileConfig;
  esClient: ElasticsearchClient;
  checkpointMs: number;
  now: number;
  signal: AbortSignal;
  maxRows?: number;
}): Promise<BucketReconcileState> => {
  const earliestMs = lookbackStart(now);
  const trackedFromMs = Math.max(
    earliestMs,
    floorToBucket(checkpointMs - config.horizonMs, config.bucketMs)
  );
  const counts =
    trackedFromMs < checkpointMs
      ? await queryBucketEventCounts(
          esClient,
          { changedFrom: iso(trackedFromMs), changedTo: iso(checkpointMs) },
          platform.events,
          config.bucketMs,
          signal,
          maxRows
        )
      : {};
  return {
    bucketCounts: pruneBucketCounts(counts, trackedFromMs),
    bucketTrackedFrom: iso(trackedFromMs),
    lastReconcileProbeAt: iso(now),
    lastRecentProbeAt: iso(now),
  };
};

type DiffBatchResult = { staleIds: string[] } | { halves: [string[], string[]] };

/** The rows of a response that name a service and a session, with what `rest` reads of them. */
const sessionRowsOf = <T>(
  response: estypes.EsqlEsqlResult,
  serviceColumn: string,
  sessionColumn: string,
  rest: (row: EsqlRow) => T
): Array<{ service: string; session: string } & T> =>
  toEsqlRows(response).flatMap((row) => {
    const service = stringOrNull(row[serviceColumn]);
    const session = stringOrNull(row[sessionColumn]);
    return service && session ? [{ service, session, ...rest(row) }] : [];
  });

const diffBatch = async (
  platform: SessionsPlatform,
  esClient: ElasticsearchClient,
  window: RebuildWindow,
  batch: string[],
  signal: AbortSignal,
  maxRows: number,
  discovered?: DiscoveredSources
): Promise<DiffBatchResult> => {
  const [rawResp, existingResp] = await Promise.all([
    queryEsql(
      esClient,
      rawSessionCountsQuery(window, batch, platform.events, maxRows, discovered?.all),
      signal
    ),
    queryEsql(
      esClient,
      existingSessionCountsQuery(`${platform.indexBase}-*`, batch, maxRows),
      signal
    ),
  ]);
  if (
    (rawResp.values.length >= maxRows || existingResp.values.length >= maxRows) &&
    batch.length > 1
  ) {
    const half = Math.ceil(batch.length / 2);
    return { halves: [batch.slice(0, half), batch.slice(half)] };
  }
  const replayByPair = new Map<string, number>();
  if (discovered?.hasReplay && platform.replayStartQuery) {
    const keys = sessionKeysOf(rawResp);
    const replayIds = supplementSessionIdsOf(batch, keys);
    if (keys.length > 0 && replayIds.length > 0) {
      const replayResp = await queryEsql(
        esClient,
        platform.replayStartQuery(window, replayIds, keys, maxRows),
        signal
      );
      for (const row of sessionRowsOf(replayResp, 'service', 'session', (r) => ({
        replayStartCount: numberOr(r.replay_start_count, 0),
      }))) {
        replayByPair.set(sessionPairKey(row.service, row.session), row.replayStartCount);
      }
    }
  }
  const rawCounts = sessionRowsOf(rawResp, 'service', 'session', (row) => ({
    eventCount: numberOr(row.event_count, 0),
    replayStartCount: numberOr(row.replay_start_count, 0),
  })).map((row) => ({
    ...row,
    replayStartCount:
      replayByPair.get(sessionPairKey(row.service, row.session)) ?? row.replayStartCount,
  }));
  const existingCounts = sessionRowsOf(existingResp, 'service.name', 'session.id', (row) => ({
    eventCount: numberOr(row.event_count, 0),
    hasReplay: row.has_replay === true,
  }));
  return { staleIds: diffStaleSessionIds({ rawCounts, existingCounts }) };
};

/** Filters candidate session IDs down to only those missing or stale in the summary index. */
export const filterStaleSessionIds = async ({
  platform,
  esClient,
  window,
  ids,
  signal,
  concurrency,
  maxRows,
  stopAt,
  discovered,
}: {
  platform: SessionsPlatform;
  esClient: ElasticsearchClient;
  window: RebuildWindow;
  ids: string[];
  signal: AbortSignal;
  concurrency: number;
  maxRows: number;
  stopAt: number;
  discovered?: DiscoveredSources;
}): Promise<{ staleIds: string[]; finished: boolean }> => {
  const batches = chunk(ids, sessionsPerQuery(maxRows));
  const stale = new Set<string>();
  while (batches.length > 0) {
    if (Date.now() >= stopAt) {
      return { staleIds: [...stale], finished: false };
    }
    const round = batches.splice(0, Math.max(1, concurrency));
    const results = await Promise.allSettled(
      round.map((batch) =>
        diffBatch(platform, esClient, window, batch, signal, maxRows, discovered)
      )
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
      if ('halves' in result.value) {
        batches.push(...result.value.halves);
      } else {
        for (const id of result.value.staleIds) {
          stale.add(id);
        }
      }
    }
  }
  return { staleIds: [...stale], finished: true };
};

export interface ReconcileDirtyBucketsResult {
  state: BucketReconcileState;
  /** Whether the probe ran: false when it wasn't due, or no bucket is sealed yet. */
  probed: boolean;
  dirtyBuckets: number;
  rebuiltSessions: number;
  /** Dirty buckets the recent probe left to the hourly one, as too busy to diff in its budget. */
  skippedBuckets: number;
  finished: boolean;
}

/**
 * Diffs the sessions of dirty buckets in the order given and rebuilds the stale ones, moving a
 * bucket's baseline to its count once it is done. Stops between buckets at `deadline` and inside
 * one at `stopAt`; a bucket left unfinished keeps its baseline, so it stays dirty.
 */
const processDirtyBuckets = async ({
  platform,
  esClient,
  buckets,
  counts,
  bucketMs,
  rebuildFromOf,
  checkpointMs,
  deadline,
  stopAt,
  concurrency,
  logger,
  maxRows,
  signal,
  maxSessionsOf,
  skipChecked,
}: {
  platform: SessionsPlatform;
  esClient: ElasticsearchClient;
  buckets: readonly DirtyBucket[];
  /** The baselines, moved here as buckets are done. */
  counts: BucketCounts;
  bucketMs: number;
  /** Where a bucket's sessions are rebuilt from. */
  rebuildFromOf: (bucket: DirtyBucket) => number;
  checkpointMs: number;
  deadline: number;
  stopAt: number;
  concurrency: number;
  logger: Logger;
  maxRows: number;
  signal: AbortSignal;
  /** How many sessions a bucket may have and still be diffed now; a busier one is skipped. */
  maxSessionsOf?: () => number;
  /**
   * Skips the ids an earlier bucket found up to date, not just the ones it rebuilt. Only sound
   * when every bucket rebuilds from the same time, so a diff there covered all a session's events.
   */
  skipChecked: boolean;
}): Promise<{ rebuiltSessions: number; skipped: number; finished: boolean }> => {
  let rebuiltSessions = 0;
  let skipped = 0;
  // A session rebuilt in an earlier bucket of this pass already has every event the probe counted,
  // rebuilt from an equal or earlier time.
  const doneIds = new Set<string>();
  for (const bucket of buckets) {
    if (Date.now() >= deadline) {
      return { rebuiltSessions, skipped, finished: false };
    }
    const bucketWindow: ChangedWindow = {
      changedFrom: iso(bucket.startMs),
      changedTo: iso(bucket.startMs + bucketMs),
    };
    const changed = await countChangedSessions(esClient, bucketWindow, platform.events, signal);
    // A count that took the rest of the time leaves none to diff the bucket in.
    if (Date.now() >= stopAt) {
      return { rebuiltSessions, skipped, finished: false };
    }
    if (changed > 0 && maxSessionsOf && changed > maxSessionsOf()) {
      skipped += 1;
      continue;
    }
    const rebuildWindow: RebuildWindow = {
      rebuildFrom: iso(rebuildFromOf(bucket)),
      changedTo: iso(checkpointMs),
    };
    // One id range at a time, as the regular pass does: a busy bucket's ids never sit in memory
    // all at once.
    let bucketFinished = true;
    if (changed > 0) {
      const discovered = await discoverWindowSources({
        esClient,
        window: rebuildWindow,
        events: platform.events,
        replayCondition: platform.replayCondition,
        signal,
        logger,
      });
      for await (const range of changedSessionIds(
        esClient,
        bucketWindow,
        platform.events,
        changed,
        signal,
        maxRows
      )) {
        if (Date.now() >= stopAt) {
          bucketFinished = false;
          break;
        }
        const ids = doneIds.size > 0 ? range.filter((id) => !doneIds.has(id)) : range;
        if (ids.length === 0) {
          continue;
        }
        const diff = await filterStaleSessionIds({
          platform,
          esClient,
          window: rebuildWindow,
          ids,
          signal,
          concurrency,
          maxRows,
          stopAt,
          discovered,
        });
        if (!diff.finished) {
          bucketFinished = false;
          break;
        }
        if (diff.staleIds.length > 0) {
          const { written, finished } = await summarizeSessionIds(
            platform,
            esClient,
            rebuildWindow,
            singleRange(diff.staleIds),
            signal,
            concurrency,
            logger,
            maxRows,
            stopAt,
            { discovered }
          );
          rebuiltSessions += written;
          if (!finished) {
            bucketFinished = false;
            break;
          }
        }
        for (const id of skipChecked ? ids : diff.staleIds) {
          doneIds.add(id);
        }
      }
    }
    if (!bucketFinished) {
      return { rebuiltSessions, skipped, finished: false };
    }
    counts[String(bucket.startMs)] = bucket.actualCount;
  }
  return { rebuiltSessions, skipped, finished: true };
};

/**
 * Probes sealed buckets within the configured horizon and rebuilds only the sessions inside dirty
 * buckets that are missing or stale in the summary index. Runs only after the regular pass has
 * caught up, sharing the remaining run budget without delaying regular freshness. Oldest bucket
 * first, so a probe the budget cuts short resumes before its oldest buckets leave the horizon.
 */
export const reconcileDirtyBuckets = async ({
  platform,
  config,
  state,
  esClient,
  checkpointMs,
  now,
  budgetMs,
  timeLimitMs,
  concurrency,
  logger,
  maxRows = ESQL_MAX_ROWS,
  signal,
}: {
  platform: SessionsPlatform;
  config: BucketReconcileConfig;
  state: BucketReconcileState;
  esClient: ElasticsearchClient;
  checkpointMs: number;
  now: number;
  budgetMs: number;
  timeLimitMs: number;
  concurrency: number;
  logger: Logger;
  maxRows?: number;
  signal: AbortSignal;
}): Promise<ReconcileDirtyBucketsResult> => {
  const nothing = { dirtyBuckets: 0, rebuiltSessions: 0, skippedBuckets: 0, finished: true };
  if (!state.bucketTrackedFrom) {
    const seeded = await seedBucketCounts({
      platform,
      config,
      esClient,
      checkpointMs,
      now,
      signal,
      maxRows,
    });
    return { state: seeded, probed: true, ...nothing };
  }

  const earliestMs = lookbackStart(now);
  const horizonFromMs = Math.max(
    earliestMs,
    floorToBucket(checkpointMs - config.horizonMs, config.bucketMs)
  );
  const trackedFromMs = Math.max(Date.parse(state.bucketTrackedFrom), horizonFromMs);
  const sealedToMs = floorToBucket(checkpointMs, config.bucketMs);
  const counts = pruneBucketCounts(state.bucketCounts, horizonFromMs);

  const lastProbeMs = state.lastReconcileProbeAt ? Date.parse(state.lastReconcileProbeAt) : null;
  if (
    trackedFromMs >= sealedToMs ||
    (lastProbeMs !== null && now - lastProbeMs < config.probeIntervalMs)
  ) {
    return {
      state: {
        bucketCounts: counts,
        bucketTrackedFrom: iso(trackedFromMs),
        lastReconcileProbeAt: state.lastReconcileProbeAt ?? null,
        lastRecentProbeAt: state.lastRecentProbeAt ?? null,
      },
      probed: false,
      ...nothing,
    };
  }

  // The run's budgets already count this probe's query, so the clock starts before it: a slow probe
  // must not carry the pass past the run's time limit, where Task Manager drops the run's state.
  const started = Date.now();
  const actual = await queryBucketEventCounts(
    esClient,
    { changedFrom: iso(trackedFromMs), changedTo: iso(sealedToMs) },
    platform.events,
    config.bucketMs,
    signal,
    maxRows
  );
  const { dirty, decayed } = findDirtyBuckets({
    trackedFromMs,
    sealedToMs,
    bucketMs: config.bucketMs,
    baseline: counts,
    actual,
  });

  // Lower baselines for buckets whose docs aged out / were deleted so future late arrivals still trigger.
  for (const [key, count] of Object.entries(decayed)) {
    if (count > 0) {
      counts[key] = count;
    } else {
      delete counts[key];
    }
  }

  const { rebuiltSessions, finished } = await processDirtyBuckets({
    platform,
    esClient,
    buckets: dirty,
    counts,
    bucketMs: config.bucketMs,
    rebuildFromOf: ({ startMs }) => Math.max(earliestMs, startMs - platform.rebuildHours * HOUR_MS),
    checkpointMs,
    deadline: started + budgetMs,
    stopAt: started + timeLimitMs,
    concurrency,
    logger,
    maxRows,
    signal,
    skipChecked: false,
  });

  return {
    state: {
      bucketCounts: pruneBucketCounts(counts, horizonFromMs),
      bucketTrackedFrom: iso(trackedFromMs),
      // Leave probe time unchanged when budget cut us off so the next run resumes immediately.
      lastReconcileProbeAt: finished ? iso(now) : (state.lastReconcileProbeAt ?? null),
      lastRecentProbeAt: state.lastRecentProbeAt ?? null,
    },
    probed: true,
    dirtyBuckets: dirty.length,
    rebuiltSessions,
    skippedBuckets: 0,
    finished,
  };
};

/**
 * Sessions the recent probe expects to diff a second for each query it runs at once, to tell a
 * bucket it can finish in its budget from one it would only start: a 5,000 session diff batch
 * takes well under a second, so this leaves room for rebuilding the stale ones.
 */
export const RECENT_DIFF_SESSIONS_PER_SECOND = 1000;

/** Whether the hourly probe is due: tracking has started and its interval has passed. */
export const isHourlyProbeDue = (
  state: BucketReconcileState,
  config: BucketReconcileConfig,
  now: number
): boolean =>
  Boolean(state.bucketTrackedFrom) &&
  (!state.lastReconcileProbeAt ||
    now - Date.parse(state.lastReconcileProbeAt) >= config.probeIntervalMs);

/** Whether the recent probe is due: tracking has started and its interval has passed. */
export const isRecentProbeDue = (
  state: BucketReconcileState,
  config: BucketReconcileConfig,
  now: number
): boolean =>
  Boolean(state.bucketTrackedFrom) &&
  (!state.lastRecentProbeAt ||
    now - Date.parse(state.lastRecentProbeAt) >= config.recentProbeIntervalMs);

/**
 * The recent probe: recounts the sealed buckets of the newest `recentWindowMs` and rebuilds the
 * sessions of those that gained at least `recentMinGain` over their baseline, or any events when
 * they had none, newest first. A smaller gain keeps its baseline, so gains add up until they cross
 * it or the hourly probe takes them. Every bucket rebuilds from the oldest dirty one's start, so a
 * session checked in one bucket is skipped in the others. Once it has counted, its time is advanced
 * even when its own budget cuts it short: what it leaves stays dirty for the next one or the hourly
 * probe.
 */
export const reconcileRecentBuckets = async ({
  platform,
  config,
  state,
  esClient,
  checkpointMs,
  now,
  budgetMs,
  concurrency,
  logger,
  maxRows = ESQL_MAX_ROWS,
  signal,
}: {
  platform: SessionsPlatform;
  config: BucketReconcileConfig;
  state: BucketReconcileState;
  esClient: ElasticsearchClient;
  checkpointMs: number;
  now: number;
  budgetMs: number;
  concurrency: number;
  logger: Logger;
  maxRows?: number;
  signal: AbortSignal;
}): Promise<ReconcileDirtyBucketsResult> => {
  const advanced: BucketReconcileState = { ...state, lastRecentProbeAt: iso(now) };
  // With nothing sealed to count yet, it doesn't count as a probe, so the next run tries again.
  const nothing = {
    state,
    probed: false,
    dirtyBuckets: 0,
    rebuiltSessions: 0,
    skippedBuckets: 0,
    finished: true,
  };
  if (!state.bucketTrackedFrom) {
    return nothing;
  }
  const earliestMs = lookbackStart(now);
  const sealedToMs = floorToBucket(checkpointMs, config.bucketMs);
  const fromMs = Math.max(
    Date.parse(state.bucketTrackedFrom),
    earliestMs,
    sealedToMs - config.recentWindowMs
  );
  if (fromMs >= sealedToMs) {
    return nothing;
  }

  const started = Date.now();
  const stopAt = started + budgetMs;
  const actual = await queryBucketEventCounts(
    esClient,
    { changedFrom: iso(fromMs), changedTo: iso(sealedToMs) },
    platform.events,
    config.bucketMs,
    signal,
    maxRows
  );
  const counts: BucketCounts = { ...state.bucketCounts };
  const dirty: DirtyBucket[] = [];
  for (let startMs = sealedToMs - config.bucketMs; startMs >= fromMs; startMs -= config.bucketMs) {
    const key = String(startMs);
    const actualCount = actual[key] ?? 0;
    const baseCount = counts[key] ?? 0;
    if (actualCount > baseCount && actualCount - baseCount >= config.recentMinGain * baseCount) {
      dirty.push({ startMs, actualCount });
    }
  }
  if (dirty.length === 0) {
    return { ...nothing, state: advanced, probed: true };
  }

  const rebuildFromMs = Math.max(
    earliestMs,
    dirty[dirty.length - 1].startMs - platform.rebuildHours * HOUR_MS
  );
  const sessionsPerMs = (RECENT_DIFF_SESSIONS_PER_SECOND * Math.max(1, concurrency)) / 1000;
  const { rebuiltSessions, skipped, finished } = await processDirtyBuckets({
    platform,
    esClient,
    buckets: dirty,
    counts,
    bucketMs: config.bucketMs,
    rebuildFromOf: () => rebuildFromMs,
    checkpointMs,
    deadline: stopAt,
    stopAt,
    concurrency,
    logger,
    maxRows,
    signal,
    maxSessionsOf: () => Math.floor((stopAt - Date.now()) * sessionsPerMs),
    skipChecked: true,
  });
  return {
    state: { ...advanced, bucketCounts: counts },
    probed: true,
    dirtyBuckets: dirty.length,
    rebuiltSessions,
    skippedBuckets: skipped,
    finished,
  };
};
