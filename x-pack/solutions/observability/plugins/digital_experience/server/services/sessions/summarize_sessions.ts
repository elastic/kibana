/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { setImmediate as yieldToEventLoop } from 'timers/promises';
import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  SESSIONS_LOOKBACK_DAYS,
  SESSIONS_MAX_ID_LENGTH,
  SESSIONS_SYNC_DELAY_SECONDS,
  sessionsIndexFor,
} from '../../../common/sessions';
import { numberOr, stringOrNull, stringsOf } from '../../lib/helpers/values';
import { describeError } from '../../lib/helpers/errors';
import { hashRanges } from './hash_ranges';
import type {
  BulkPlacement,
  PlacedDocument,
  SessionsCompanion,
  SessionsPlatform,
  SummaryDocument,
} from './sessions_platforms';
import {
  ESQL_MAX_ROWS,
  PAGE_KEY_COLUMN,
  SESSION_IDS_COLUMN,
  bucketEventCountsQuery,
  anyEventQuery,
  changedBrowserSessionsQuery,
  changedSessionIdsQuery,
  changedSessionsCountQuery,
  newestEventQuery,
  type ChangedWindow,
  type RebuildWindow,
  type SessionEvents,
  type SessionKey,
  type SummaryQuery,
} from './summary_queries';
import { sessionDocumentId, toEsqlRows, type EsqlRow } from './summary_documents';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const LONG_SESSION_MS = 15 * MINUTE_MS;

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
 * Summary rows turned into documents and bulk lines per tick. Mapping a full batch at once blocked a
 * small Kibana's event loop for about half a second, delaying its other requests and tasks.
 */
export const ROWS_PER_TICK = 500;
/** All of a bulk response that `isRetryable` and the warning about left out summaries read. */
export const BULK_FILTER_PATH = 'errors,items.*.error,items.*.status';

export interface SummarizeSessionsParams {
  platform: SessionsPlatform;
  esClient: ElasticsearchClient;
  signal: AbortSignal;
  now: number;
  /** Events before it are summarized; `null` to start from the lookback. */
  checkpoint: string | null;
  /** Skip already long browser sessions for one run, then sweep the overlapping window. */
  deferLongSessions?: boolean;
  deferredUntil?: string;
  /**
   * Summarizes no event before it, on top of the lookback: retention would drop the week holding
   * it as soon as it was written. `null` or missing while nothing is deleted.
   */
  earliest?: number | null;
  /** Summarizes no event from it on; the sync delay bounds it either way. */
  until?: number;
  /**
   * Summarizes up to now rather than the sync delay before it, but returns a checkpoint no later
   * than the delay: the events inside it may still be arriving, so the next run summarizes them
   * again, from the checkpoint, and rewrites these summaries. For the sessions nobody could see
   * otherwise, as every session summarized twice would double the work of a run.
   */
  reachNow?: boolean;
  /**
   * With `reachNow`, the checkpoint goes no further than it either: where the events have landed,
   * from `syncWatermark`, so a lagging ingest pipeline's events are still summarized as they land.
   * Never before the checkpoint the run started from.
   */
  settledUntil?: number;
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
  /**
   * Windows ending after this write their summaries with `refresh=wait_for`: a probe later in the
   * run diffs against them, and Elasticsearch shows a write to searches only once it refreshes.
   */
  waitForRefreshAfter?: number;
  /**
   * Whether the window that ends the run writes with `refresh=wait_for`, so a caught up run saves
   * a state that readers can trust. A run that is already slow leaves it out: the wait is up to a
   * refresh interval for each round of the window, which for a window that spans the whole run
   * adds to what makes it slow. Defaults to true.
   */
  waitForRefreshAtEnd?: boolean;
}

export interface SummarizeSessionsResult {
  /** End of a window whose long sessions are still due on the next run. */
  deferredUntil?: string;
  /**
   * Where this run started: the lookback for a run with no checkpoint, the checkpoint otherwise.
   * The task records it as where the summaries start after a first run or a rebuild.
   */
  from: string;
  checkpoint: string;
  windowMs: number;
  /** True when discovery reached the sync delay and the next run can wait for its interval. */
  caughtUp: boolean;
  sessions: number;
  /** Per-bucket raw event counts observed in completed windows when `bucketTracking` is set. */
  observedBucketCounts?: Record<string, number>;
}

const iso = (time: number): string => new Date(time).toISOString();

/** Midnight UTC `SESSIONS_LOOKBACK_DAYS` ago: older events are never summarized. */
export const lookbackStart = (now: number): number => {
  const start = new Date(now - SESSIONS_LOOKBACK_DAYS * DAY_MS);
  return Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
};

export const queryEsql = (
  esClient: ElasticsearchClient,
  { query, params, filter }: SummaryQuery,
  signal: AbortSignal
): Promise<estypes.EsqlEsqlResult> =>
  // A shard that fails fails the query, so a failure never writes partial summaries.
  esClient.esql.query(
    { query, params, ...(filter ? { filter } : {}), allow_partial_results: false },
    { signal }
  );

export const runEsql = async (
  esClient: ElasticsearchClient,
  query: SummaryQuery,
  signal: AbortSignal
): Promise<EsqlRow[]> => toEsqlRows(await queryEsql(esClient, query, signal));

/**
 * Where the regular pass may summarize up to: the sync delay, but no further than just past the
 * newest event Elasticsearch has, so events a lagging ingest pipeline still holds are summarized as
 * they land instead of being passed by and left to the probes. Never further back than `maxLagMs`:
 * with no event that recent, the application may just be quiet. An event within the sync delay
 * says the pipeline keeps up, which one `LIMIT 1` query finds on most runs; only without one does
 * it read the newest event's time.
 */
export const syncWatermark = async (
  esClient: ElasticsearchClient,
  events: SessionEvents,
  now: number,
  maxLagMs: number,
  signal: AbortSignal
): Promise<number> => {
  const ceiling = now - SESSIONS_SYNC_DELAY_SECONDS * 1000;
  const floor = Math.min(ceiling, now - maxLagMs);
  const [recent] = await runEsql(
    esClient,
    anyEventQuery({ changedFrom: iso(ceiling), changedTo: iso(now) }, events),
    signal
  );
  if (recent) {
    return ceiling;
  }
  const [row] = await runEsql(
    esClient,
    newestEventQuery({ changedFrom: iso(floor), changedTo: iso(ceiling) }, events),
    signal
  );
  const newest = Date.parse(stringOrNull(row?.newest) ?? '');
  return Number.isFinite(newest) ? Math.min(ceiling, Math.max(floor, newest + 1)) : floor;
};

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

/**
 * The bulk lines writing the summaries: an action keyed by the document's id, then the summary.
 * Each one names the index of the week of its `start`, so a rewrite always lands on the same
 * document, and one whose times straddle a week also clears the copy under the later one.
 */
const toWeeklyBulkLines = <T extends object>(
  indexBase: string,
  documents: T[],
  placementOf: (document: T) => BulkPlacement,
  bodyOf: (document: T) => object = (document) => document
): string =>
  documents
    .map((document) => {
      const { _id, start, end } = placementOf(document);
      const _index = sessionsIndexFor(indexBase, start);
      // The start is the earliest event seen so far, so a late earlier event can move it back over
      // a week boundary and strand the copy written under the later week. Only a document whose
      // times straddle the boundary can have one, so only those pay for the delete.
      const ended = sessionsIndexFor(indexBase, end);
      const stranded =
        ended === _index ? '' : `${JSON.stringify({ delete: { _index: ended, _id } })}\n`;
      return `${stranded}${JSON.stringify({ index: { _index, _id } })}\n${JSON.stringify(
        bodyOf(document)
      )}\n`;
    })
    .join('');

const toBulkLines = (indexBase: string, documents: SummaryDocument[]): string =>
  toWeeklyBulkLines(indexBase, documents, (document) => ({
    _id: sessionDocumentId(document.service.name, document.session.id),
    start: document.start_time,
    end: document.end_time,
  }));

/** The bulk lines writing a companion's summaries, each where its companion places it. */
const toCompanionBulkLines = (indexBase: string, placed: PlacedDocument[]): string =>
  toWeeklyBulkLines(
    indexBase,
    placed,
    ({ placement }) => placement,
    ({ document }) => document
  );

/**
 * The bulk body of a summary query's rows, built `ROWS_PER_TICK` rows at a time between event loop
 * turns, so a batch never holds all its summaries nor its whole body. Counts the summaries in
 * `written` as it yields them; a chunk without any yields nothing.
 */
async function* toBulkBody<T>(
  { columns, values }: estypes.EsqlEsqlResult,
  toDocuments: (rows: EsqlRow[]) => T[],
  toLines: (documents: T[]) => string,
  written: { summaries: number }
): AsyncGenerator<string> {
  for (let start = 0; start < values.length; start += ROWS_PER_TICK) {
    await yieldToEventLoop();
    const documents = toDocuments(
      toEsqlRows({ columns, values: values.slice(start, start + ROWS_PER_TICK) })
    );
    if (documents.length > 0) {
      written.summaries += documents.length;
      yield toLines(documents);
    }
  }
}

async function* startingWith(first: string, rest: AsyncGenerator<string>): AsyncGenerator<string> {
  yield first;
  yield* rest;
}

export const countChangedSessions = async (
  esClient: ElasticsearchClient,
  window: ChangedWindow,
  events: SessionEvents,
  signal: AbortSignal
): Promise<number> => {
  const [row] = await runEsql(esClient, changedSessionsCountQuery(window, events), signal);
  return typeof row?.sessions === 'number' ? row.sessions : 0;
};

type BulkItem = Pick<estypes.BulkResponseItem, 'status' | 'error'>;

/** A bulk response filtered to `BULK_FILTER_PATH`. */
interface BulkResult {
  errors: boolean;
  items: Array<Partial<Record<estypes.BulkOperationType, BulkItem>>>;
}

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
const isRetryable = ({ status, error }: BulkItem): boolean =>
  status !== 400 || !DOCUMENT_ERRORS.has(error?.type ?? '');

/**
 * Whether a delete had nothing to clear. A session that straddles a week clears the copy stranded
 * under the later week, which no session may have started yet: its index is then missing, and
 * there was never a copy.
 */
const isNothingToClear = ({ error }: BulkItem): boolean =>
  error?.type === 'index_not_found_exception';

/**
 * Writes a batch's summaries in one bulk request, and returns how many: on serverless a bulk waits
 * about 0.15 to 0.4s for durability whatever its size, so 5,000 summaries in bulks of 2,000 waited
 * three times as long. A batch holds at most one ES|QL response's rows (`esqlMaxRows`, 10,000), and
 * its body is streamed as it is built rather than held whole with every summary: that took a batch
 * of 5,000 browser sessions from about 16 MB of Kibana memory to 8 (see `query_performance.md`).
 * With `waitForRefresh` the answer comes once the summaries are searchable, which takes up to the
 * index's refresh interval; only a window that ends a run asks for it (see `summarizeSessions`).
 */
const writeSummaries = async <T>(
  esClient: ElasticsearchClient,
  rows: estypes.EsqlEsqlResult,
  toDocuments: (rows: EsqlRow[]) => T[],
  toLines: (documents: T[]) => string,
  signal: AbortSignal,
  logger: Logger,
  waitForRefresh: boolean
): Promise<number> => {
  const written = { summaries: 0 };
  const body = toBulkBody(rows, toDocuments, toLines, written);
  // Elasticsearch refuses a bulk without any action, so rows that make no summary write nothing.
  const first = await body.next();
  if (first.done) {
    return 0;
  }
  // The transport never retries a streamed body, which it cannot send again: a connection error
  // fails the window, and the next run summarizes it again. Every line names its own index, as a
  // batch is written across the weeks its sessions started in.
  const response = await esClient.transport.request<BulkResult>(
    {
      method: 'POST',
      path: '/_bulk',
      querystring: {
        filter_path: BULK_FILTER_PATH,
        ...(waitForRefresh ? { refresh: 'wait_for' } : {}),
      },
      // `Readable.from` reads a chunk ahead at most, so a slow Elasticsearch never queues it all here.
      bulkBody: Readable.from(startingWith(first.value, body)),
      meta: { name: 'bulk' },
    },
    { signal }
  );
  if (!response.errors) {
    return written.summaries;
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
  // Clearing a stranded copy is the only part of a bulk that may fail without failing the window.
  // The summaries themselves were written, the copy only makes readers count that session twice,
  // and the next run to summarize it tries the delete again. A key granted before the delete was
  // added has no privilege for it, so a window that waited for one would never pass at all.
  const stranded = response.items.flatMap((item) =>
    item.delete?.error && !isNothingToClear(item.delete) ? [item.delete] : []
  );
  const [uncleared] = stranded;
  if (uncleared) {
    const { type, reason } = uncleared.error ?? {};
    logger.warn(
      `Could not clear ${stranded.length} stranded session ${
        stranded.length === 1 ? 'summary' : 'summaries'
      }, which readers count twice until those sessions are summarized again: ${
        type ?? 'unknown'
      }: ${reason ?? ''}`
    );
  }
  return written.summaries;
};

/**
 * The ids of the sessions with an event in the window, an `IDS_PER_QUERY` hash range per query, each
 * queried only when it is asked for. The count only sets how many ranges there are: a range's query
 * returns all of its ids, so events that arrive after the count make a range larger and are
 * summarized too, rather than left out.
 */
export async function* changedSessionIds(
  esClient: ElasticsearchClient,
  window: ChangedWindow,
  events: SessionEvents,
  changedSessions: number,
  signal: AbortSignal,
  maxRows: number
): AsyncGenerator<string[]> {
  for (const range of hashRanges(Math.ceil(changedSessions / IDS_PER_QUERY))) {
    const rows = await runEsql(
      esClient,
      changedSessionIdsQuery(window, range, events, maxRows),
      signal
    );
    yield rows.flatMap((row) =>
      // A longer id could be summarized but never opened, as the detail route refuses it.
      stringsOf(row[SESSION_IDS_COLUMN]).filter(({ length }) => length <= SESSIONS_MAX_ID_LENGTH)
    );
  }
}

/**
 * A companion's rows for a batch of one session, which has no smaller batch to split into: page
 * after page, while a page fills the response, each written before the next is read.
 */
async function* companionPages(
  esClient: ElasticsearchClient,
  companion: SessionsCompanion,
  window: RebuildWindow,
  batch: string[],
  first: estypes.EsqlEsqlResult,
  signal: AbortSignal,
  maxRows: number
): AsyncGenerator<estypes.EsqlEsqlResult> {
  const keyIndex = first.columns.findIndex(({ name }) => name === PAGE_KEY_COLUMN);
  let page = first;
  yield page;
  while (page.values.length >= maxRows) {
    const after = page.values[page.values.length - 1][keyIndex];
    if (typeof after !== 'string') {
      throw new Error(`The ${companion.name} rows of session ${batch[0]} have no page key.`);
    }
    page = await queryEsql(esClient, companion.summaryQuery(window, batch, maxRows, after), signal);
    yield page;
  }
}

const SESSION_KEY_COLUMNS = ['service', 'session'] as const;

/** The batch ids of the sessions of `keys`, as sent, so a supplement reads those sessions alone. */
export const supplementSessionIdsOf = (
  batch: readonly string[],
  keys: readonly SessionKey[]
): string[] => {
  const sessions = new Set(keys.map(({ session }) => session));
  return batch.filter((id) => sessions.has(id.toLowerCase()));
};

/** The sessions of the summary rows, as their `service` and `session` columns key them. */
export const sessionKeysOf = ({ columns, values }: estypes.EsqlEsqlResult): SessionKey[] => {
  const [serviceAt, sessionAt] = SESSION_KEY_COLUMNS.map((key) =>
    columns.findIndex(({ name }) => name === key)
  );
  if (serviceAt < 0 || sessionAt < 0) {
    return [];
  }
  return values.flatMap((row) => {
    const service = row[serviceAt];
    const session = row[sessionAt];
    return typeof service === 'string' && typeof session === 'string' ? [{ service, session }] : [];
  });
};

/**
 * The summary rows with the other columns of each supplement's row of the same `service` and
 * `session`, null where a supplement has none for the session.
 */
export const joinSessionColumns = (
  response: estypes.EsqlEsqlResult,
  supplements: readonly estypes.EsqlEsqlResult[]
): estypes.EsqlEsqlResult => {
  if (supplements.length === 0) {
    return response;
  }
  const keyOf = (columns: estypes.EsqlEsqlColumnInfo[], row: estypes.FieldValue[]): string => {
    const indexes = SESSION_KEY_COLUMNS.map((key) => columns.findIndex(({ name }) => name === key));
    return JSON.stringify(indexes.map((index) => (index < 0 ? null : (row[index] ?? null))));
  };
  const joined = supplements.map(({ columns, values }) => {
    const extra = columns.flatMap((column, index) =>
      (SESSION_KEY_COLUMNS as readonly string[]).includes(column.name) ? [] : [{ column, index }]
    );
    const byKey = new Map(values.map((row) => [keyOf(columns, row), row]));
    return { extra, byKey };
  });
  return {
    ...response,
    columns: [
      ...response.columns,
      ...joined.flatMap(({ extra }) => extra.map(({ column }) => column)),
    ],
    values: response.values.map((row) => {
      const key = keyOf(response.columns, row);
      return [
        ...row,
        ...joined.flatMap(({ extra, byKey }) => {
          const match = byKey.get(key);
          return extra.map(({ index }) => match?.[index] ?? null);
        }),
      ];
    }),
  };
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
  waitForRefresh: boolean
): Promise<BatchResult> => {
  const { companions, supplementQueries = [] } = platform;
  const [summaryResponse, companionResponses] = await Promise.all([
    queryEsql(esClient, platform.summaryQuery(window, batch, maxRows), signal),
    Promise.all(
      companions.map((companion) =>
        queryEsql(esClient, companion.summaryQuery(window, batch, maxRows), signal)
      )
    ),
  ]);
  // Any query filling its response may have left rows out, so the batch is split for all of them.
  const filled = [summaryResponse, ...companionResponses].some(
    ({ values }) => values.length >= maxRows
  );
  if (filled && batch.length > 1) {
    const half = Math.ceil(batch.length / 2);
    return { halves: [batch.slice(0, half), batch.slice(half)] };
  }
  // Read for the sessions the summary returned, so a cut response never joins another's row.
  const keys = sessionKeysOf(summaryResponse);
  const sessionIds = supplementSessionIdsOf(batch, keys);
  const supplementResponses =
    keys.length === 0
      ? []
      : await Promise.all(
          supplementQueries.map((query) =>
            queryEsql(esClient, query(window, sessionIds, keys, maxRows), signal)
          )
        );
  const written = await writeSummaries(
    esClient,
    joinSessionColumns(summaryResponse, supplementResponses),
    platform.toDocuments,
    (documents) => toBulkLines(platform.indexBase, documents),
    signal,
    logger,
    waitForRefresh
  );
  if (companions.length === 0) {
    return { written };
  }
  const sessionRows = toEsqlRows(summaryResponse);
  for (const [index, companion] of companions.entries()) {
    for await (const page of companionPages(
      esClient,
      companion,
      window,
      batch,
      companionResponses[index],
      signal,
      maxRows
    )) {
      await writeSummaries(
        esClient,
        page,
        (rows) => companion.toPlacedDocuments(rows, sessionRows),
        (placed) => toCompanionBulkLines(companion.indexBase, placed),
        signal,
        logger,
        waitForRefresh
      );
    }
  }
  return { written };
};

/**
 * Rebuilds the sessions of the window's id ranges in batches whose rows fit an ES|QL response,
 * `concurrency` at a time; a batch that still fills one, as ids that several applications share have
 * a row each, is split in two. It queries a range's ids only once fewer than a round's are left, so
 * a window holds about one range of ids rather than all of them (320,000 ids took 19.5 MB), and
 * every round but the last is full. A failed batch fails the window once the others of its round
 * are done. Starts no round after `stopAt`, and then reports the window unfinished; a window whose
 * last round ended past `stopAt` is still finished. With `waitForRefresh`, each write returns once
 * Elasticsearch shows it to searches, about a second, rather than right away.
 */
export const summarizeSessionIds = async (
  platform: SessionsPlatform,
  esClient: ElasticsearchClient,
  window: RebuildWindow,
  idRanges: AsyncIterable<string[]>,
  signal: AbortSignal,
  concurrency: number,
  logger: Logger,
  maxRows: number,
  stopAt: number,
  { waitForRefresh = false }: { waitForRefresh?: boolean } = {}
): Promise<{ written: number; finished: boolean }> => {
  const batchSize = sessionsPerQuery(maxRows);
  const roundSize = Math.max(1, concurrency);
  const ranges = idRanges[Symbol.asyncIterator]();
  let rangesLeft = true;
  // The ids queried so far, of which those from `next` on are in no batch yet.
  let ids: string[] = [];
  let next = 0;
  const halves: string[][] = [];
  let written = 0;
  while (rangesLeft || next < ids.length || halves.length > 0) {
    // With ids still waiting, the window is unfinished without querying another range.
    if (Date.now() >= stopAt && (next < ids.length || halves.length > 0)) {
      return { written, finished: false };
    }
    while (rangesLeft && ids.length - next < roundSize * batchSize) {
      const range = await ranges.next();
      if (range.done) {
        rangesLeft = false;
      } else {
        // `concat`, as spreading 100,000 ids into `push` can overflow the call stack.
        ids = ids.slice(next).concat(range.value);
        next = 0;
      }
    }
    const round: string[][] = [];
    for (; round.length < roundSize && next < ids.length; next += batchSize) {
      round.push(ids.slice(next, next + batchSize));
    }
    round.push(...halves.splice(0, roundSize - round.length));
    if (round.length === 0) {
      break;
    }
    // Checked again here, as the range just queried may have taken the rest of the time.
    if (Date.now() >= stopAt) {
      return { written, finished: false };
    }
    const results = await Promise.allSettled(
      round.map((batch) =>
        summarizeBatch(platform, esClient, window, batch, signal, logger, maxRows, waitForRefresh)
      )
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        throw result.reason;
      }
      if ('halves' in result.value) {
        halves.push(...result.value.halves);
      } else {
        written += result.value.written;
      }
    }
  }
  return { written, finished: true };
};

// On the first run skip known long sessions. On the next, skip only short sessions already
// written in the first part of the window. A missing summary is always due.
const selectBrowserSessions = async (
  esClient: ElasticsearchClient,
  indexBase: string,
  window: ChangedWindow,
  limit: number,
  signal: AbortSignal,
  deferredUntil?: string
) => {
  const rows = await runEsql(esClient, changedBrowserSessionsQuery(window, limit), signal);
  // A full response may be truncated. Fall back to the usual hash ranges.
  if (rows.length >= limit) {
    return;
  }
  const sweepFrom = deferredUntil ? Date.parse(deferredUntil) : Infinity;
  const due = new Set<string>();
  const candidates = new Map<string, string>();
  for (const { service, session, latest } of rows) {
    if (
      typeof service !== 'string' ||
      typeof session !== 'string' ||
      typeof latest !== 'string' ||
      service.length > SESSIONS_MAX_ID_LENGTH ||
      session.length > SESSIONS_MAX_ID_LENGTH
    ) {
      return;
    }
    if (Date.parse(latest) >= sweepFrom) {
      due.add(session);
    } else {
      candidates.set(sessionDocumentId(service, session), session);
    }
  }
  if (candidates.size > 0) {
    const earliest = Date.parse(window.changedFrom) - DAY_MS;
    const weeks = [
      sessionsIndexFor(indexBase, earliest),
      sessionsIndexFor(indexBase, window.changedTo),
    ];
    const duration = deferredUntil ? { lt: LONG_SESSION_MS } : { gte: LONG_SESSION_MS };
    const time = deferredUntil
      ? { end_time: { gte: window.changedFrom } }
      : { start_time: { gte: iso(earliest) } };
    const response = await esClient.search(
      {
        index: [...new Set(weeks)],
        ignore_unavailable: true,
        allow_partial_search_results: false,
        _source: false,
        track_total_hits: false,
        size: candidates.size,
        query: {
          bool: {
            filter: [
              { ids: { values: [...candidates.keys()] } },
              { range: { duration_ms: duration } },
              { range: time },
            ],
          },
        },
      },
      { signal }
    );
    for (const { _id } of response.hits.hits) {
      if (_id) {
        candidates.delete(_id);
      }
    }
    for (const id of candidates.values()) {
      due.add(id);
    }
  }
  // A single rebuild covers every application sharing an id.
  const deferred =
    !deferredUntil && rows.some(({ session }) => typeof session === 'string' && !due.has(session));
  return { ids: [...due], deferred };
};

async function* singleRange(ids: string[]) {
  yield ids;
}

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
  deferLongSessions = false,
  deferredUntil,
  earliest: earliestParam = null,
  until: untilParam = Infinity,
  rebuildUntil,
  windowMs,
  budgetMs,
  timeLimitMs,
  concurrency,
  logger,
  maxRows = ESQL_MAX_ROWS,
  reachNow = false,
  settledUntil = Infinity,
  bucketTracking,
  waitForRefreshAfter = Infinity,
  waitForRefreshAtEnd = true,
}: SummarizeSessionsParams): Promise<SummarizeSessionsResult> => {
  const settledAt = now - SESSIONS_SYNC_DELAY_SECONDS * 1000;
  const until = Math.min(untilParam, reachNow ? now : settledAt);
  const earliest = Math.max(lookbackStart(now), earliestParam ?? 0);
  const started = Date.now();
  const deadline = started + budgetMs;
  const stopAt = started + timeLimitMs;
  const maxSessions = maxSessionsPerWindow(maxRows);
  const batchSize = sessionsPerQuery(maxRows);
  let from = Math.max(checkpoint ? Date.parse(checkpoint) : earliest, earliest);
  const runFrom = from;
  const checkpointAt = (time: number): string =>
    iso(reachNow ? Math.max(runFrom, Math.min(time, settledAt, settledUntil)) : time);
  let size = Math.min(Math.max(windowMs, MIN_WINDOW_MS), MAX_WINDOW_MS);
  let sessions = 0;
  let deferred = false;
  const trackFromMs = bucketTracking
    ? Math.max(
        earliest,
        // The previous run already counted this part of the overlapping sweep.
        deferredUntil ? Date.parse(deferredUntil) : 0,
        Math.floor((until - bucketTracking.horizonMs) / bucketTracking.bucketMs) *
          bucketTracking.bucketMs
      )
    : Infinity;
  const observedBucketCounts: Record<string, number> | undefined = bucketTracking ? {} : undefined;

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
        const selected =
          (deferLongSessions || deferredUntil) &&
          from === runFrom &&
          to === until &&
          changed <= batchSize
            ? await selectBrowserSessions(
                esClient,
                platform.indexBase,
                window,
                Math.min(maxRows, batchSize + 1),
                signal,
                deferredUntil
              ).catch((error) => {
                signal.throwIfAborted();
                logger.debug(
                  `Rebuilding all changed sessions after lookup failed: ${describeError(error)}`
                );
                return undefined;
              })
            : undefined;
        const { written, finished } = await summarizeSessionIds(
          platform,
          esClient,
          {
            changedTo: iso(Math.max(to, rebuildUntil ?? to)),
            rebuildFrom: iso(Math.max(earliest, from - platform.rebuildHours * HOUR_MS)),
          },
          selected
            ? singleRange(selected.ids)
            : changedSessionIds(esClient, window, platform.events, changed, signal, maxRows),
          signal,
          concurrency,
          logger,
          maxRows,
          stopAt,
          {
            // The window that ends the run: a run that is caught up saves its state next, which tells
            // readers the sessions are there, so they must be searchable by then. One refresh shows
            // every write before it, and waiting on every window would slow a backfill by up to the
            // refresh interval for each batch. The ones inside the probes' horizon wait too, as a
            // probe later in the run diffs against them.
            waitForRefresh: (waitForRefreshAtEnd && to >= until) || to > waitForRefreshAfter,
          }
        );
        sessions += written;
        deferred = selected?.deferred ?? false;
        if (!finished) {
          // A window the run reached after others had only part of the time limit: the windows
          // before it stay done, and the next run starts on it with all of the limit.
          if (from !== runFrom) {
            return {
              from: iso(runFrom),
              checkpoint: checkpointAt(from),
              windowMs: Math.max(MIN_WINDOW_MS, to - from),
              caughtUp: false,
              sessions,
              observedBucketCounts,
            };
          }
          if (to - from <= MIN_WINDOW_MS) {
            throw new Error(windowTooLargeMessage(changed, timeLimitMs));
          }
          // The checkpoint stays, and the next run starts at once on half the window. The
          // summaries this run wrote are rebuilt again, which only costs the work.
          return {
            from: iso(runFrom),
            checkpoint: checkpointAt(from),
            windowMs: Math.max(MIN_WINDOW_MS, Math.floor((to - from) / 2)),
            caughtUp: false,
            sessions,
            observedBucketCounts,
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
    from: iso(runFrom),
    // Keep the published checkpoint behind deferred work, even across a restart.
    checkpoint: deferred ? iso(runFrom) : checkpointAt(from),
    ...(deferred ? { deferredUntil: iso(from) } : {}),
    windowMs: size,
    caughtUp: from >= until,
    sessions,
    observedBucketCounts,
  };
};
