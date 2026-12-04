/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setImmediate as yieldToEventLoop } from 'timers/promises';
import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { chunk } from 'lodash';
import {
  SESSIONS_LOOKBACK_DAYS,
  SESSIONS_MAX_ID_LENGTH,
  SESSIONS_SYNC_DELAY_SECONDS,
} from '../../../common/sessions';
import { numberOr, stringOrNull, stringsOf } from '../../lib/helpers/values';
import { hashRanges } from './hash_ranges';
import type { SessionsPlatform, SummaryDocument } from './sessions_platforms';
import {
  ESQL_MAX_ROWS,
  SESSION_IDS_COLUMN,
  bucketEventCountsQuery,
  changedSessionIdsQuery,
  changedSessionsCountQuery,
  type ChangedWindow,
  type RebuildWindow,
  type SessionEvents,
  type SummaryQuery,
} from './summary_queries';
import { sessionDocumentId, toEsqlRows, type EsqlRow } from './summary_documents';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Sessions rebuilt per summary query: half the ES|QL row limit, so reused session ids still fit. */
export const SESSIONS_PER_QUERY = ESQL_MAX_ROWS / 2;
/** The same, against the rows this cluster actually returns, which it may cap lower. */
export const sessionsPerQuery = (maxRows: number): number =>
  Math.max(1, Math.min(SESSIONS_PER_QUERY, Math.floor(maxRows / 2)));
/**
 * Changed session ids fetched per query. Each query aggregates the whole window, so fewer and larger
 * ones are cheaper: at 137,000 changed sessions, one query took 0.6s against 13s for one per 5,000.
 */
export const IDS_PER_QUERY = 100_000;
/**
 * More changed sessions than this, and the window is halved: a run must finish its windows. Counted
 * in the batches this cluster's rows allow, so a lowered row limit means smaller windows rather
 * than many more queries per window.
 */
export const maxSessionsPerWindow = (maxRows: number): number => 64 * sessionsPerQuery(maxRows);
export const MAX_SESSIONS_PER_WINDOW = maxSessionsPerWindow(ESQL_MAX_ROWS);
export const MIN_WINDOW_MS = MINUTE_MS;
export const MAX_WINDOW_MS = DAY_MS;
/** The first window of a backfill; it then grows or shrinks with the sessions found. */
export const INITIAL_WINDOW_MS = HOUR_MS;
/**
 * Summary rows turned into documents per tick. Mapping a full batch at once blocked a small Kibana's
 * event loop for about half a second, delaying its other requests and tasks.
 */
export const ROWS_PER_TICK = 500;

export interface SummarizeSessionsParams {
  platform: SessionsPlatform;
  esClient: ElasticsearchClient;
  signal: AbortSignal;
  now: number;
  /** Events before it are summarized; `null` to start from the lookback. */
  checkpoint: string | null;
  /** Summarizes no event from it on; the sync delay bounds it either way. */
  until?: number;
  /**
   * Rebuilds the sessions from their events up to it rather than up to their window's end: a
   * reconcile pass must not drop the events the regular pass has summarized past the window.
   */
  rebuildUntil?: number;
  windowMs: number;
  /** Starts no window after this much time, so the run ends before its timeout. */
  budgetMs: number;
  /**
   * Stops a window between rounds of summary queries after this much time, and ends the run with
   * the window unfinished and halved: Task Manager drops the result of a run that outlasts its
   * timeout, so the next would retry the same window without end.
   */
  timeLimitMs: number;
  /** Summary queries run at once, each with its own batch of sessions. */
  concurrency: number;
  logger: Logger;
  /** Rows a response of this cluster holds, from `esqlMaxRows`. */
  maxRows?: number;
  /**
   * When set, records per-bucket raw event counts observed before fetching changed session IDs
   * for windows overlapping the last `horizonMs`, so late arrivals can be detected without
   * `event.ingested`.
   */
  bucketTracking?: { bucketMs: number; horizonMs: number };
}

export interface WrittenSessionSummary {
  service: string;
  session: string;
  eventCount: number;
  hasReplay: boolean;
}

export interface SummarizeSessionsResult {
  checkpoint: string;
  windowMs: number;
  /** True when every event up to the sync delay is summarized. */
  caughtUp: boolean;
  sessions: number;
  /** Per-bucket raw event counts observed in completed windows when `bucketTracking` is set. */
  observedBucketCounts?: Record<string, number>;
  /** Summaries written during this run (for same-tick reconcile diffing before ES refreshes). */
  writtenSummaries?: WrittenSessionSummary[];
}

const iso = (time: number): string => new Date(time).toISOString();

/** Midnight UTC `SESSIONS_LOOKBACK_DAYS` ago: older events are never summarized. */
export const lookbackStart = (now: number): number => {
  const start = new Date(now - SESSIONS_LOOKBACK_DAYS * DAY_MS);
  return Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
};

export const queryEsql = (
  esClient: ElasticsearchClient,
  { query, params }: SummaryQuery,
  signal: AbortSignal
): Promise<estypes.EsqlEsqlResult> =>
  // A shard that fails fails the query, so a failure never writes partial summaries.
  esClient.esql.query({ query, params, allow_partial_results: false }, { signal });

export const runEsql = async (
  esClient: ElasticsearchClient,
  query: SummaryQuery,
  signal: AbortSignal
): Promise<EsqlRow[]> => toEsqlRows(await queryEsql(esClient, query, signal));

/** Queries per-bucket raw event counts for `window`, keyed by epoch-ms bucket start string. */
export const queryBucketEventCounts = async (
  esClient: ElasticsearchClient,
  window: ChangedWindow,
  events: SessionEvents,
  bucketMs: number,
  signal: AbortSignal,
  maxRows: number = ESQL_MAX_ROWS
): Promise<Record<string, number>> => {
  const rows = await runEsql(
    esClient,
    bucketEventCountsQuery(window, events, bucketMs, maxRows),
    signal
  );
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const bucketIso = stringOrNull(row.bucket);
    const eventsCount = numberOr(row.events, 0);
    if (!bucketIso || eventsCount <= 0) {
      continue;
    }
    const startMs = Date.parse(bucketIso);
    if (Number.isFinite(startMs)) {
      const key = String(Math.floor(startMs / bucketMs) * bucketMs);
      counts[key] = (counts[key] ?? 0) + eventsCount;
    }
  }
  return counts;
};

/** The summaries of a summary query's rows, `ROWS_PER_TICK` at a time between event loop turns. */
const toSessionDocumentsInChunks = async (
  { columns, values }: estypes.EsqlEsqlResult,
  toDocuments: SessionsPlatform['toDocuments']
): Promise<SummaryDocument[]> => {
  const documents: SummaryDocument[] = [];
  for (let start = 0; start < values.length; start += ROWS_PER_TICK) {
    await yieldToEventLoop();
    const rows = toEsqlRows({ columns, values: values.slice(start, start + ROWS_PER_TICK) });
    documents.push(...toDocuments(rows));
  }
  return documents;
};

export const countChangedSessions = async (
  esClient: ElasticsearchClient,
  window: ChangedWindow,
  events: SessionEvents,
  signal: AbortSignal
): Promise<number> => {
  const [row] = await runEsql(esClient, changedSessionsCountQuery(window, events), signal);
  return typeof row?.sessions === 'number' ? row.sessions : 0;
};

/**
 * Bulk failures that are the document's own: every retry hits them again, so those summaries are
 * left out rather than stalling the window and every session behind it.
 */
const DOCUMENT_ERRORS = new Set([
  'document_parsing_exception',
  'illegal_argument_exception',
  'mapper_parsing_exception',
  'strict_dynamic_mapping_exception',
]);

/**
 * Whether another run could get past this bulk failure. Anything that is not the document's own is
 * the index's or the cluster's and is worth retrying: a 403 once the key loses access, a 429 from a
 * busy cluster, and the 400 a closed index answers for every item, which must not pass for a window
 * of bad documents and take the checkpoint with it.
 */
const isRetryable = ({ status, error }: estypes.BulkResponseItem): boolean =>
  status !== 400 || !DOCUMENT_ERRORS.has(error?.type ?? '');

/**
 * Writes a batch's summaries in one bulk request: on serverless a bulk waits about 0.15 to 0.4s for
 * durability whatever its size, so 5,000 summaries in bulks of 2,000 waited three times as long.
 * A batch holds at most one ES|QL response's rows (`esqlMaxRows`, 10,000: about 13 MB).
 */
const writeSessions = async (
  esClient: ElasticsearchClient,
  index: string,
  documents: SummaryDocument[],
  signal: AbortSignal,
  logger: Logger
): Promise<void> => {
  if (documents.length === 0) {
    return;
  }
  const operations = documents.flatMap((document) => [
    {
      index: {
        _index: index,
        _id: sessionDocumentId(document.service.name, document.session.id),
      },
    },
    document,
  ]);
  const response = await esClient.bulk({ operations }, { signal });
  if (!response.errors) {
    return;
  }
  const failures = response.items.flatMap((item) => (item.index?.error ? [item.index] : []));
  const retryable = failures.find(isRetryable);
  if (retryable) {
    const { type, reason } = retryable.error ?? {};
    throw new Error(`Writing session summaries failed: ${type ?? 'unknown'}: ${reason ?? ''}`);
  }
  const [rejected] = failures;
  if (rejected) {
    const { type, reason } = rejected.error ?? {};
    logger.warn(
      `Elasticsearch rejected ${failures.length} session ${
        failures.length === 1 ? 'summary, which is' : 'summaries, which are'
      } left out: ${type ?? 'unknown'}: ${reason ?? ''}`
    );
  }
};

/** The ids of the sessions with an event in the window, `IDS_PER_QUERY` hash range at a time. */
export const changedSessionIds = async (
  esClient: ElasticsearchClient,
  window: ChangedWindow,
  events: SessionEvents,
  changedSessions: number,
  signal: AbortSignal,
  maxRows: number
): Promise<string[]> => {
  let ids: string[] = [];
  for (const range of hashRanges(Math.ceil(changedSessions / IDS_PER_QUERY))) {
    const rows = await runEsql(
      esClient,
      changedSessionIdsQuery(window, range, events, maxRows),
      signal
    );
    // `concat`, as spreading 100,000 ids into `push` can overflow the call stack.
    ids = ids.concat(
      ...rows.map((row) =>
        // A longer id could be summarized but never opened, as the detail route refuses it.
        stringsOf(row[SESSION_IDS_COLUMN]).filter(({ length }) => length <= SESSIONS_MAX_ID_LENGTH)
      )
    );
  }
  return ids;
};

/** The sessions written, or the two halves of a batch whose rows filled the ES|QL response. */
type BatchResult = { written: number } | { halves: [string[], string[]] };

const summarizeBatch = async (
  platform: SessionsPlatform,
  esClient: ElasticsearchClient,
  window: RebuildWindow,
  batch: string[],
  signal: AbortSignal,
  logger: Logger,
  maxRows: number,
  onWritten?: (documents: SummaryDocument[]) => void
): Promise<BatchResult> => {
  const response = await queryEsql(esClient, platform.summaryQuery(window, batch, maxRows), signal);
  if (response.values.length >= maxRows && batch.length > 1) {
    const half = Math.ceil(batch.length / 2);
    return { halves: [batch.slice(0, half), batch.slice(half)] };
  }
  const documents = await toSessionDocumentsInChunks(response, platform.toDocuments);
  await writeSessions(esClient, platform.index, documents, signal, logger);
  onWritten?.(documents);
  return { written: documents.length };
};

/**
 * Rebuilds the sessions of `ids` in batches whose rows fit an ES|QL response, `concurrency` at a
 * time; a batch that still fills one, as ids that several applications share have a row each, is
 * split in two. A failed batch fails the window once the others of its round are done. Starts no
 * round after `stopAt`, and then reports the window unfinished.
 */
export const summarizeSessionIds = async (
  platform: SessionsPlatform,
  esClient: ElasticsearchClient,
  window: RebuildWindow,
  ids: string[],
  signal: AbortSignal,
  concurrency: number,
  logger: Logger,
  maxRows: number,
  stopAt: number,
  onWritten?: (documents: SummaryDocument[]) => void
): Promise<{ written: number; finished: boolean }> => {
  const batches = chunk(ids, sessionsPerQuery(maxRows));
  let written = 0;
  while (batches.length > 0) {
    if (Date.now() >= stopAt) {
      return { written, finished: false };
    }
    const round = batches.splice(0, Math.max(1, concurrency));
    const results = await Promise.allSettled(
      round.map((batch) =>
        summarizeBatch(platform, esClient, window, batch, signal, logger, maxRows, onWritten)
      )
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
      if ('halves' in result.value) {
        batches.push(...result.value.halves);
      } else {
        written += result.value.written;
      }
    }
  }
  return { written, finished: true };
};

/** Why a run stopped at a one-minute window it could not finish: there is nothing left to halve. */
export const windowTooLargeMessage = (sessions: number, timeLimitMs: number): string =>
  `The ${sessions} sessions changed in one minute take longer than ${Math.round(
    timeLimitMs / 1000
  )}s to summarize, the most a run can take, so the summaries cannot move past it. Raise xpack.digital_experience.sessions.concurrency, or the capacity of Elasticsearch.`;

/**
 * Summarizes the sessions with events after the checkpoint, window by window, oldest first, until
 * it reaches the sync delay or runs out of time. Each window fetches the ids of its sessions, then
 * rebuilds them from the platform's `rebuildHours` before it, so a later window corrects the
 * summaries of an earlier one. The checkpoint only moves past a window once all of it is written.
 */
export const summarizeSessions = async ({
  platform,
  esClient,
  signal,
  now,
  checkpoint,
  until: untilParam = Infinity,
  rebuildUntil,
  windowMs,
  budgetMs,
  timeLimitMs,
  concurrency,
  logger,
  maxRows = ESQL_MAX_ROWS,
  bucketTracking,
}: SummarizeSessionsParams): Promise<SummarizeSessionsResult> => {
  const until = Math.min(untilParam, now - SESSIONS_SYNC_DELAY_SECONDS * 1000);
  const earliest = lookbackStart(now);
  const started = Date.now();
  const deadline = started + budgetMs;
  const stopAt = started + timeLimitMs;
  const maxSessions = maxSessionsPerWindow(maxRows);
  let from = Math.max(checkpoint ? Date.parse(checkpoint) : earliest, earliest);
  const runFrom = from;
  let size = Math.min(Math.max(windowMs, MIN_WINDOW_MS), MAX_WINDOW_MS);
  let sessions = 0;
  const trackFromMs = bucketTracking
    ? Math.max(
        earliest,
        Math.floor((until - bucketTracking.horizonMs) / bucketTracking.bucketMs) *
          bucketTracking.bucketMs
      )
    : Infinity;
  const observedBucketCounts: Record<string, number> | undefined = bucketTracking ? {} : undefined;
  const writtenSummaries: Map<string, WrittenSessionSummary> | undefined = bucketTracking
    ? new Map()
    : undefined;
  const recordWritten = writtenSummaries
    ? (documents: SummaryDocument[]) => {
        for (const doc of documents) {
          const eventCount = (doc as { event_count?: unknown }).event_count;
          const hasReplay = (doc as { has_replay?: unknown }).has_replay;
          if (typeof eventCount === 'number' && typeof hasReplay === 'boolean') {
            const key = `${doc.service.name}\0${doc.session.id}`;
            const prev = writtenSummaries.get(key);
            writtenSummaries.set(key, {
              service: doc.service.name,
              session: doc.session.id,
              eventCount: prev ? Math.max(prev.eventCount, eventCount) : eventCount,
              hasReplay: prev ? prev.hasReplay || hasReplay : hasReplay,
            });
          }
        }
      }
    : undefined;

  while (from < until && Date.now() < deadline) {
    const to = Math.min(until, from + size);
    const window: ChangedWindow = { changedFrom: iso(from), changedTo: iso(to) };
    const changed = await countChangedSessions(esClient, window, platform.events, signal);
    if (changed > maxSessions && to - from > MIN_WINDOW_MS) {
      size = Math.max(MIN_WINDOW_MS, Math.floor((to - from) / 2));
    } else {
      let windowCounts: Record<string, number> | undefined;
      if (changed > 0) {
        if (bucketTracking && to > trackFromMs) {
          // Count before fetching changed session IDs so an event arriving in between can never
          // inflate the baseline without being summarized (zero false negatives).
          windowCounts = await queryBucketEventCounts(
            esClient,
            { changedFrom: iso(Math.max(from, trackFromMs)), changedTo: iso(to) },
            platform.events,
            bucketTracking.bucketMs,
            signal,
            maxRows
          );
        }
        const ids = await changedSessionIds(
          esClient,
          window,
          platform.events,
          changed,
          signal,
          maxRows
        );
        const { written, finished } = await summarizeSessionIds(
          platform,
          esClient,
          {
            changedTo: iso(Math.max(to, rebuildUntil ?? to)),
            rebuildFrom: iso(Math.max(earliest, from - platform.rebuildHours * HOUR_MS)),
          },
          ids,
          signal,
          concurrency,
          logger,
          maxRows,
          stopAt,
          recordWritten
        );
        sessions += written;
        if (!finished) {
          // A window the run reached after others had only part of the time limit: the windows
          // before it stay done, and the next run starts on it with all of the limit.
          if (from !== runFrom) {
            return {
              checkpoint: iso(from),
              windowMs: Math.max(MIN_WINDOW_MS, to - from),
              caughtUp: false,
              sessions,
              ...(observedBucketCounts ? { observedBucketCounts } : {}),
            };
          }
          if (to - from <= MIN_WINDOW_MS) {
            throw new Error(windowTooLargeMessage(changed, timeLimitMs));
          }
          // The checkpoint stays, and the next run starts at once on half the window. The
          // summaries this run wrote are rebuilt again, which only costs the work.
          return {
            checkpoint: iso(from),
            windowMs: Math.max(MIN_WINDOW_MS, Math.floor((to - from) / 2)),
            caughtUp: false,
            sessions,
            ...(observedBucketCounts ? { observedBucketCounts } : {}),
          };
        }
      }
      if (observedBucketCounts && windowCounts) {
        for (const [key, count] of Object.entries(windowCounts)) {
          observedBucketCounts[key] = (observedBucketCounts[key] ?? 0) + count;
        }
      }
      from = to;
      if (changed < maxSessions / 4) {
        size = Math.min(MAX_WINDOW_MS, size * 2);
      }
    }
  }

  return {
    checkpoint: iso(from),
    windowMs: size,
    caughtUp: from >= until,
    sessions,
    ...(observedBucketCounts ? { observedBucketCounts } : {}),
    ...(writtenSummaries ? { writtenSummaries: [...writtenSummaries.values()] } : {}),
  };
};
