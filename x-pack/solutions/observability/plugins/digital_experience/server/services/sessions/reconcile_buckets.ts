/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { chunk } from 'lodash';
import { EVENT_REPLAY_START } from '../../../common/otel_data';
import { SESSIONS_SYNC_DELAY_STEPS_SECONDS } from '../../../common/sessions';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../common/otel_source_fields';
import { numberOr, stringOrNull } from '../../lib/helpers/values';
import type { BucketReconcileConfig, SessionsPlatform } from './sessions_platforms';
import {
  changedSessionIds,
  countChangedSessions,
  lookbackStart,
  queryBucketEventCounts,
  queryEsql,
  sessionsPerQuery,
  summarizeSessionIds,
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
  /** Where the buckets the last finished probe counted end: the ones after it are new to the next. */
  bucketsProbedTo?: string | null;
  /**
   * Late events a probe the budget cut short found in the buckets it finished. Their baselines
   * moved, so the resumed probe no longer sees them; it counts them with its own.
   */
  lateEventsCarried?: number;
}

/** The carried late events of a state, left out when there are none. */
export const carriedLateEventsOf = ({
  lateEventsCarried,
}: Pick<BucketReconcileState, 'lateEventsCarried'>): Pick<
  BucketReconcileState,
  'lateEventsCarried'
> => (lateEventsCarried ? { lateEventsCarried } : {});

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

/** Lightweight raw per-session event + replay-start counts over `rebuildWindow` (no FORK). */
export const rawSessionCountsQuery = (
  window: RebuildWindow,
  sessionIds: readonly string[],
  events: SessionEvents,
  maxRows: number = ESQL_MAX_ROWS
): SummaryQuery => ({
  query: `${NULLIFY_UNMAPPED_FIELDS}
${events('rebuild_from', 'changed_to')}
  AND ${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})
| EVAL is_replay_start = COALESCE(${OTEL_EVENT_NAME}, "") == ${escapeStringValue(
    EVENT_REPLAY_START
  )}
| STATS event_count = COUNT(*) WHERE NOT is_replay_start,
        replay_start_count = COUNT(*) WHERE is_replay_start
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
  maxRows: number
): Promise<DiffBatchResult> => {
  const [rawResp, existingResp] = await Promise.all([
    queryEsql(esClient, rawSessionCountsQuery(window, batch, platform.events, maxRows), signal),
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
  const rawCounts = sessionRowsOf(rawResp, 'service', 'session', (row) => ({
    eventCount: numberOr(row.event_count, 0),
    replayStartCount: numberOr(row.replay_start_count, 0),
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
}: {
  platform: SessionsPlatform;
  esClient: ElasticsearchClient;
  window: RebuildWindow;
  ids: string[];
  signal: AbortSignal;
  concurrency: number;
  maxRows: number;
  stopAt: number;
}): Promise<{ staleIds: string[]; finished: boolean }> => {
  const batches = chunk(ids, sessionsPerQuery(maxRows));
  const stale = new Set<string>();
  while (batches.length > 0) {
    if (Date.now() >= stopAt) {
      return { staleIds: [...stale], finished: false };
    }
    const round = batches.splice(0, Math.max(1, concurrency));
    const results = await Promise.allSettled(
      round.map((batch) => diffBatch(platform, esClient, window, batch, signal, maxRows))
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
  /**
   * Events in the buckets sealed since the last finished probe, from `measureFromMs`; 0 without a
   * probe.
   */
  probedEvents: number;
  /** How many of those arrived after their bucket was counted. */
  lateEvents: number;
  dirtyBuckets: number;
  rebuiltSessions: number;
  finished: boolean;
}

/**
 * Probes sealed buckets within the configured horizon and rebuilds only the sessions inside dirty
 * buckets that are missing or stale in the summary index. Runs only after the regular pass has
 * caught up, sharing the remaining run budget without delaying regular freshness.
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
  measureFromMs,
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
  /** The buckets from here on are the ones `probedEvents` and `lateEvents` measure. */
  measureFromMs?: number;
  signal: AbortSignal;
}): Promise<ReconcileDirtyBucketsResult> => {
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
    return {
      state: seeded,
      probedEvents: 0,
      lateEvents: 0,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      finished: true,
    };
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
        ...(state.bucketsProbedTo ? { bucketsProbedTo: state.bucketsProbedTo } : {}),
        ...carriedLateEventsOf(state),
      },
      probedEvents: 0,
      lateEvents: 0,
      dirtyBuckets: 0,
      rebuiltSessions: 0,
      finished: true,
    };
  }

  // The run's budgets already count this probe's query, so the clock starts before it: a slow probe
  // must not carry the pass past the run's time limit, where Task Manager drops the run's state.
  const started = Date.now();
  const deadline = started + budgetMs;
  const stopAt = started + timeLimitMs;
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

  // How much of what the buckets sealed since the last finished probe hold came late, from
  // `measureFromMs`: those show how well the wait they were counted with works. Each bucket is
  // judged once, by the first probe after it, and the late events and the total come from the same
  // buckets, so a burst counts once and quiet hours don't magnify a busy hour's stragglers. Events
  // that arrive after their bucket was judged are rebuilt all the same but don't count: those of the
  // last minutes before a probe, a small part of its hour, and any over an hour late, which no wait
  // helps.
  const measuredFromMs = Math.max(
    measureFromMs ?? trackedFromMs,
    state.bucketsProbedTo ? Date.parse(state.bucketsProbedTo) : trackedFromMs
  );
  const measures = (startMs: number): boolean => startMs >= measuredFromMs;
  let probedEvents = 0;
  let lateEvents = 0;
  for (let startMs = trackedFromMs; startMs < sealedToMs; startMs += config.bucketMs) {
    if (measures(startMs)) {
      const key = String(startMs);
      const actualCount = actual[key] ?? 0;
      probedEvents += actualCount;
      lateEvents += Math.max(0, actualCount - (counts[key] ?? 0));
    }
  }

  // Lower baselines for buckets whose docs aged out / were deleted so future late arrivals still trigger.
  for (const [key, count] of Object.entries(decayed)) {
    if (count > 0) {
      counts[key] = count;
    } else {
      delete counts[key];
    }
  }

  let rebuiltSessions = 0;
  let completedBuckets = 0;
  // The late events in the buckets this probe finishes, which a resumed probe would no longer see.
  let settledLateEvents = 0;
  const settle = ({ startMs, actualCount }: DirtyBucket): void => {
    const key = String(startMs);
    if (measures(startMs)) {
      settledLateEvents += Math.max(0, actualCount - (counts[key] ?? 0));
    }
    counts[key] = actualCount;
    completedBuckets += 1;
  };
  // Sessions already rebuilt in an earlier dirty bucket of this pass have already incorporated
  // every event visible to the upfront probe (and used an equal-or-earlier rebuildFrom).
  const rebuiltIds = new Set<string>();

  for (const bucket of dirty) {
    if (Date.now() >= deadline) {
      break;
    }
    const bucketWindow: ChangedWindow = {
      changedFrom: iso(bucket.startMs),
      changedTo: iso(bucket.startMs + config.bucketMs),
    };
    const changed = await countChangedSessions(esClient, bucketWindow, platform.events, signal);
    if (changed === 0) {
      settle(bucket);
      continue;
    }
    const rebuildWindow: RebuildWindow = {
      rebuildFrom: iso(Math.max(earliestMs, bucket.startMs - platform.rebuildHours * HOUR_MS)),
      changedTo: iso(checkpointMs),
    };
    // One id range at a time, as the regular pass does: a busy bucket's ids never sit in memory
    // all at once, only the ones found stale are kept, to skip them in later buckets.
    let bucketFinished = true;
    for await (const range of changedSessionIds(
      esClient,
      bucketWindow,
      platform.events,
      changed,
      signal,
      maxRows
    )) {
      const ids = rebuiltIds.size > 0 ? range.filter((id) => !rebuiltIds.has(id)) : range;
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
          stopAt
        );
        rebuiltSessions += written;
        if (!finished) {
          bucketFinished = false;
          break;
        }
        for (const id of diff.staleIds) {
          rebuiltIds.add(id);
        }
      }
    }
    if (!bucketFinished) {
      break;
    }
    settle(bucket);
  }

  const allFinished = completedBuckets === dirty.length;
  const carried = state.lateEventsCarried ?? 0;
  return {
    state: {
      bucketCounts: pruneBucketCounts(counts, horizonFromMs),
      bucketTrackedFrom: iso(trackedFromMs),
      // Leave probe time unchanged when budget cut us off so the next run resumes immediately.
      lastReconcileProbeAt: allFinished ? iso(now) : (state.lastReconcileProbeAt ?? null),
      ...(allFinished
        ? { bucketsProbedTo: iso(sealedToMs) }
        : state.bucketsProbedTo
          ? { bucketsProbedTo: state.bucketsProbedTo }
          : {}),
      ...(allFinished
        ? {}
        : carriedLateEventsOf({ lateEventsCarried: carried + settledLateEvents })),
    },
    probedEvents,
    lateEvents: allFinished ? lateEvents + carried : lateEvents,
    dirtyBuckets: dirty.length,
    rebuiltSessions,
    finished: allFinished,
  };
};

/** The share of events arriving late that makes a probe count as late. */
export const LATE_SHARE = 0.01;
/** Late probes in a row before the summaries wait longer. */
export const LATE_PROBES_TO_WAIT_LONGER = 2;
/**
 * Probes in a row with under `LATE_SHARE` of events late before the summaries wait less. A wait long
 * enough hides the lateness it waits for, so only a long run without it says a shorter one would
 * do; with hourly probes, a day. Should it not, the wait goes back up two probes later. Fewer late
 * events count as none, as nearly every application has a few stragglers.
 */
export const CLEAN_PROBES_TO_WAIT_LESS = 24;
/** How long a wait that did not help stays out of reach. */
export const SYNC_DELAY_CEILING_MS = 24 * HOUR_MS;

export interface SyncDelayState {
  /** How recent an event may be and still wait for the next run. */
  syncDelaySeconds: number;
  /** Late probes in a row (positive), or probes in a row with under `LATE_SHARE` late (negative). */
  lateProbeStreak: number;
  /** The checkpoint when the wait last changed: the buckets after it show how well it works. */
  syncDelaySince: string | null;
  /** The late share that last raised the wait, until a probe shows whether waiting helped. */
  lateShareBeforeStep: number | null;
  /** A wait that did not help, which the wait stays below until `syncDelayCeilingUntil`. */
  syncDelayCeilingSeconds: number | null;
  syncDelayCeilingUntil: string | null;
}

/** How a probe changed the wait: `reverted` when the last raise did not help. */
export type SyncDelayChange = 'longer' | 'shorter' | 'reverted' | null;

/**
 * The wait after a probe. It goes one step of `SESSIONS_SYNC_DELAY_STEPS_SECONDS` longer once at
 * least `LATE_SHARE` of events arrives late in two probes in a row, and one step shorter after a long
 * run of probes with less. Fewer late events are what the probe itself fixes, and a share, unlike a
 * count of late buckets, doesn't grow with traffic.
 *
 * Events late by more than any wait, from clients that were offline or whose clocks are wrong, keep
 * arriving late however long the summaries wait. So a raise is checked: unless the late share has at
 * least halved or dropped under `LATE_SHARE`, the wait goes back, and stays below that step for a
 * day. The check waits a horizon after the raise, until then the wait stays as it is.
 */
export const nextSyncDelay = (
  state: SyncDelayState,
  { probedEvents, lateEvents }: Pick<ReconcileDirtyBucketsResult, 'probedEvents' | 'lateEvents'>,
  { now, checkpoint, horizonMs }: { now: number; checkpoint: string; horizonMs: number }
): { state: SyncDelayState; change: SyncDelayChange } => {
  const steps: readonly number[] = SESSIONS_SYNC_DELAY_STEPS_SECONDS;
  const step = Math.max(0, steps.indexOf(state.syncDelaySeconds));
  const ceilingHolds =
    state.syncDelayCeilingSeconds !== null &&
    state.syncDelayCeilingUntil !== null &&
    Date.parse(state.syncDelayCeilingUntil) > now;
  let current: SyncDelayState = {
    ...state,
    syncDelaySeconds: steps[step],
    ...(ceilingHolds ? {} : { syncDelayCeilingSeconds: null, syncDelayCeilingUntil: null }),
  };
  if (probedEvents === 0) {
    return { state: current, change: null };
  }
  const moveTo = (to: number, changes: Partial<SyncDelayState> = {}): SyncDelayState => ({
    ...current,
    syncDelaySeconds: steps[to],
    lateProbeStreak: 0,
    syncDelaySince: checkpoint,
    lateShareBeforeStep: null,
    ...changes,
  });
  const share = lateEvents / probedEvents;

  if (current.lateShareBeforeStep !== null) {
    const raisedAt = current.syncDelaySince === null ? null : Date.parse(current.syncDelaySince);
    if (raisedAt !== null && Date.parse(checkpoint) - raisedAt < horizonMs) {
      return { state: current, change: null };
    }
    if (share >= LATE_SHARE && share > current.lateShareBeforeStep / 2 && step > 0) {
      return {
        state: moveTo(step - 1, {
          syncDelayCeilingSeconds: steps[step],
          syncDelayCeilingUntil: new Date(now + SYNC_DELAY_CEILING_MS).toISOString(),
        }),
        change: 'reverted',
      };
    }
    current = { ...current, lateShareBeforeStep: null };
  }

  if (share >= LATE_SHARE) {
    const streak = Math.max(0, current.lateProbeStreak) + 1;
    const longer = step + 1;
    const allowed =
      longer < steps.length &&
      (current.syncDelayCeilingSeconds === null || steps[longer] < current.syncDelayCeilingSeconds);
    return streak >= LATE_PROBES_TO_WAIT_LONGER && allowed
      ? { state: moveTo(longer, { lateShareBeforeStep: share }), change: 'longer' }
      : { state: { ...current, lateProbeStreak: streak }, change: null };
  }
  const streak = Math.min(0, current.lateProbeStreak) - 1;
  return -streak >= CLEAN_PROBES_TO_WAIT_LESS && step > 0
    ? { state: moveTo(step - 1), change: 'shorter' }
    : { state: { ...current, lateProbeStreak: streak }, change: null };
};
