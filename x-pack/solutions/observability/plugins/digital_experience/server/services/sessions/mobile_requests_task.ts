/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, ElasticsearchClient, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { TaskCost } from '@kbn/task-manager-plugin/server';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import {
  MOBILE_REQUESTS_INDEX_BASE,
  MOBILE_REQUESTS_READ_PATTERN,
  MOBILE_REQUESTS_TASK_TYPE,
  MOBILE_REQUESTS_WINDOW_MINUTES,
  MOBILE_SESSIONS_RECONCILE_HOURS,
  SESSIONS_SYNC_DELAY_SECONDS,
  sessionsSummariesEarliest,
  type SessionsRetention,
  type SessionsSettings,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { esqlMaxRows } from './esql_max_rows';
import { numberOr } from '../../lib/helpers/values';
import { MAX_HISTOGRAM_VALUES, toMobileRequestRollups } from './mobile_request_rollup_documents';
import {
  CURSOR_MS_COLUMN,
  mobileRequestRollupQuery,
  mobileRequestWindowCountsQuery,
  type RollupRange,
} from './mobile_request_rollup_queries';
import {
  findDirtyBuckets,
  floorToBucket,
  pruneBucketCounts,
  type BucketCounts,
} from './reconcile_buckets';
import {
  getSessionsIndices,
  oldestSessionsWeek,
  putSessionsIndexTemplate,
  sessionsIndexTemplateExists,
} from './sessions_index';
import { MOBILE_REQUESTS_ROLLUPS } from './sessions_platforms';
import {
  NO_API_KEY_MESSAGE,
  apiKeyIdOf,
  newerVersionMessage,
  withConfiguredInterval,
} from './sessions_task';
import { lookbackStart, queryEsql, writePlacedDocuments } from './summarize_sessions';
import { toEsqlRows, type EsqlRow } from './summary_documents';
import { PAGE_KEY_COLUMN } from './summary_queries';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WINDOW_MS = MOBILE_REQUESTS_WINDOW_MINUTES * MINUTE_MS;
/** A run starts no range or page after this, so it returns well within Task Manager's timeout. */
const RUN_BUDGET_MS = 45 * 1000;
const INITIAL_RANGE_MS = HOUR_MS;
const MAX_RANGE_MS = DAY_MS;
/**
 * How long after its time a span may arrive and still be rolled up: the SDKs buffer spans on the
 * device, as the mobile sessions task allows for.
 */
const LATE_HORIZON_MS = MOBILE_SESSIONS_RECONCILE_HOURS * HOUR_MS;
/** The full probe recounts every window of the horizon this often. */
const FULL_PROBE_INTERVAL_MS = HOUR_MS;
/** Between full probes, the recent one recounts the newest `RECENT_PROBE_MS` this often. */
const RECENT_PROBE_INTERVAL_MS = 5 * MINUTE_MS;
const RECENT_PROBE_MS = 30 * MINUTE_MS;
/** The share of a run's budget recounting may take, leaving the rest to roll up what it found. */
const PROBE_COUNT_SHARE = 0.5;
/** Runs in a row out of time without progress before the status shows it as a failure. */
const STALLED_RUNS = 3;

/** Where a window left part-way by a run goes on from in the next. */
const resumeSchema = schema.object({
  window: schema.string(),
  /** The page key of its last rollup written: the next page starts after it. */
  afterKey: schema.string(),
  /** The generation its rollups so far were written with, which the rest keep. */
  generation: schema.number(),
  /** The spans the window had when its rebuild started. */
  spans: schema.number(),
});

export type WindowResume = TypeOf<typeof resumeSchema>;

const stateSchemaV1 = schema.object({
  version: schema.maybe(schema.number()),
  /** Every window before it is rolled up. */
  checkpoint: schema.maybe(schema.nullable(schema.string())),
  rangeMs: schema.maybe(schema.number()),
  caughtUp: schema.maybe(schema.boolean()),
  lastRunAt: schema.maybe(schema.nullable(schema.string())),
  lastSuccessAt: schema.maybe(schema.nullable(schema.string())),
  lastError: schema.maybe(
    schema.nullable(schema.object({ message: schema.string(), at: schema.string() }))
  ),
  apiKeyInvalid: schema.maybe(schema.boolean()),
  failedApiKeyId: schema.maybe(schema.nullable(schema.string())),
  /** The start of the oldest week of rollups, which readers may ask for. */
  summariesFrom: schema.maybe(schema.nullable(schema.string())),
  lastWriteAt: schema.maybe(schema.nullable(schema.string())),
  /** Where the rollups start, after a rebuild or a gap. */
  summarizedFrom: schema.maybe(schema.nullable(schema.string())),
  /** The spans each window of the horizon was rolled up from, by its start (epoch ms). */
  windowCounts: schema.maybe(schema.recordOf(schema.string(), schema.number())),
  /** A window left part-way, which the next run goes on with. */
  resume: schema.maybe(schema.nullable(resumeSchema)),
  lastFullProbeAt: schema.maybe(schema.nullable(schema.string())),
  lastRecentProbeAt: schema.maybe(schema.nullable(schema.string())),
  /** The full probe under way has recounted every window before it. */
  fullProbeFrom: schema.maybe(schema.nullable(schema.string())),
  /** Runs in a row that ran out of time without progress. */
  stalledRuns: schema.maybe(schema.number()),
});

export type MobileRequestsTaskState = TypeOf<typeof stateSchemaV1>;

const iso = (timeMs: number): string => new Date(timeMs).toISOString();
const floorToWindow = (timeMs: number): number => floorToBucket(timeMs, WINDOW_MS);

interface RolledUp {
  written: number;
  /** The rows of the responses the rollups were written from. */
  rows: number;
  /** Whether a response filled, so the range was split or paged: the next range is halved. */
  filled: boolean;
}

/**
 * Thrown when a run's budget runs out mid-range: every window before `completedTo` was rolled up
 * whole, and the window at it wrote its keys up to `afterKey`, if any.
 */
export class RollupBudgetError extends Error {
  constructor(
    public readonly completedTo: number,
    public readonly afterKey: string | null,
    public readonly written: number
  ) {
    super('The run ran out of time mid-range');
  }
}

interface RollUpParams {
  esClient: ElasticsearchClient;
  range: RollupRange;
  maxRows: number;
  signal: AbortSignal;
  logger: Logger;
  generation: number;
  /** The page key a window's rows go on after, when a run left it part-way. */
  after?: string;
  withinBudget?: () => boolean;
}

/** Past every page key and millisecond: a page from it starts at the next key. */
const AFTER_KEY_MS = Number.MAX_SAFE_INTEGER;

/**
 * The rollup query's rows of one window, which has no smaller range to split into: page after
 * page, while a page fills the response, each from after the last row's key and duration.
 */
async function* windowPages(
  { esClient, range, maxRows, signal, withinBudget = () => true }: RollUpParams,
  first: EsqlRow[]
): AsyncGenerator<EsqlRow[]> {
  let page = first;
  yield page;
  while (page.length >= maxRows) {
    if (!withinBudget()) {
      throw new RollupBudgetError(Date.parse(range.from), null, 0);
    }
    const last = page[page.length - 1];
    const after = { key: String(last[PAGE_KEY_COLUMN]), ms: numberOr(last[CURSOR_MS_COLUMN], -1) };
    page = toEsqlRows(
      await queryEsql(esClient, mobileRequestRollupQuery(range, maxRows, after), signal)
    );
    yield page;
  }
}

/**
 * Writes rollups strictly, each bulk waiting until they're searchable, so once a range returns
 * every rollup it wrote can be read, on whichever shard it went to.
 */
const writeRollups = async (
  { esClient, signal, logger, generation }: RollUpParams,
  rows: readonly EsqlRow[]
): Promise<number> => {
  const placed = toMobileRequestRollups(rows, { generation });
  for (const { document } of placed) {
    if (document.duration.histogram_rounded) {
      logger.warn(
        `${MOBILE_REQUESTS_ROLLUPS.label}: ${document.http.method} ${document.endpoint ?? ''} took more than ${MAX_HISTOGRAM_VALUES} distinct milliseconds in the minute of ${document['@timestamp']}; its duration histogram is kept at fewer significant digits.`
      );
    }
  }
  return writePlacedDocuments(esClient, MOBILE_REQUESTS_INDEX_BASE, placed, signal, logger, true);
};

/**
 * Rolls up the windows of `range`. A response that fills is split in two halves, as the sessions
 * batches are, down to one window, whose rows are read page by page: a key's rows are held until
 * they end, so a rollup whose rows go on into the next page is written with all of them. Every
 * write is strict, and a page past `withinBudget` throws a `RollupBudgetError` saying how far the
 * range got.
 */
export const rollUpRange = async (params: RollUpParams): Promise<RolledUp> => {
  const { esClient, range, maxRows, signal, after, withinBudget = () => true } = params;
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  const first = toEsqlRows(
    await queryEsql(
      esClient,
      mobileRequestRollupQuery(
        range,
        maxRows,
        after === undefined ? undefined : { key: after, ms: AFTER_KEY_MS }
      ),
      signal
    )
  );
  if (after === undefined && first.length >= maxRows && to - from > WINDOW_MS) {
    if (!withinBudget()) {
      throw new RollupBudgetError(from, null, 0);
    }
    const middle = iso(from + floorToWindow((to - from) / 2));
    const left = await rollUpRange({ ...params, range: { from: range.from, to: middle } });
    let right: RolledUp;
    try {
      right = await rollUpRange({ ...params, range: { from: middle, to: range.to } });
    } catch (error) {
      throw error instanceof RollupBudgetError
        ? new RollupBudgetError(error.completedTo, error.afterKey, left.written + error.written)
        : error;
    }
    return { written: left.written + right.written, rows: left.rows + right.rows, filled: true };
  }

  let written = 0;
  let rows = 0;
  let held: EsqlRow[] = [];
  let writtenThrough = after ?? null;
  try {
    for await (const page of windowPages(params, first)) {
      rows += page.length;
      const full = page.length >= maxRows;
      const pending = [...held, ...page];
      // The last key's rows may go on in the next page: held until they end.
      const lastKey = full ? page[page.length - 1][PAGE_KEY_COLUMN] : undefined;
      const ended = full ? pending.filter((row) => row[PAGE_KEY_COLUMN] !== lastKey) : pending;
      held = full ? pending.filter((row) => row[PAGE_KEY_COLUMN] === lastKey) : [];
      written += await writeRollups(params, ended);
      if (ended.length > 0) {
        writtenThrough = String(ended[ended.length - 1][PAGE_KEY_COLUMN]);
      }
    }
  } catch (error) {
    throw error instanceof RollupBudgetError
      ? new RollupBudgetError(from, writtenThrough, written)
      : error;
  }
  return { written, rows, filled: first.length >= maxRows || after !== undefined };
};

/**
 * Deletes the rollups of `range` written before `generation`, as when a rebuild moved a request to
 * another key, and those from before rollups had generations. Run once the rebuild is whole, so a
 * failed one leaves the window's rollups readable.
 */
const deleteOlderGenerations = async (
  esClient: ElasticsearchClient,
  { from, to }: RollupRange,
  generation: number,
  signal: AbortSignal
): Promise<void> => {
  await esClient.deleteByQuery(
    {
      index: MOBILE_REQUESTS_READ_PATTERN,
      ignore_unavailable: true,
      allow_no_indices: true,
      conflicts: 'proceed',
      query: {
        bool: {
          filter: [{ range: { '@timestamp': { gte: from, lt: to } } }],
          should: [
            { range: { generation: { lt: generation } } },
            { bool: { must_not: { exists: { field: 'generation' } } } },
          ],
          minimum_should_match: 1,
        },
      },
    },
    { signal }
  );
};

/**
 * The spans per window in `range` now, by its start, in slices of at most `maxRows` windows, so
 * each slice's response holds all of its windows.
 */
export const countWindows = async (
  esClient: ElasticsearchClient,
  { from, to }: RollupRange,
  maxRows: number,
  signal: AbortSignal
): Promise<BucketCounts> => {
  const counts: BucketCounts = {};
  const sliceMs = Math.max(1, maxRows) * WINDOW_MS;
  for (let start = Date.parse(from); start < Date.parse(to); start += sliceMs) {
    const slice = { from: iso(start), to: iso(Math.min(start + sliceMs, Date.parse(to))) };
    for (const row of toEsqlRows(
      await queryEsql(esClient, mobileRequestWindowCountsQuery(slice, maxRows), signal)
    )) {
      const window = typeof row.window_start === 'string' ? Date.parse(row.window_start) : NaN;
      if (Number.isFinite(window) && typeof row.spans === 'number') {
        counts[String(window)] = row.spans;
      }
    }
  }
  return counts;
};

/** Contiguous runs of window starts, as ranges of whole windows of at most `maxMs` each. */
export const rangesOfWindows = (
  starts: readonly number[],
  maxMs: number = Infinity
): RollupRange[] => {
  const ranges: RollupRange[] = [];
  for (const start of [...starts].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (
      last &&
      Date.parse(last.to) === start &&
      start + WINDOW_MS - Date.parse(last.from) <= maxMs
    ) {
      last.to = iso(start + WINDOW_MS);
    } else {
      ranges.push({ from: iso(start), to: iso(start + WINDOW_MS) });
    }
  }
  return ranges;
};

const halved = (rangeMs: number): number => Math.max(WINDOW_MS, floorToWindow(rangeMs / 2));

interface WindowsRolledUp extends RolledUp {
  /** Every window before it was rolled up whole: the range's end unless the budget ran out. */
  completedTo: number;
  /** Where the window the budget ran out in goes on from, when it wrote some of its keys. */
  resume: WindowResume | null;
  /** The spans of each completed window when its rebuild started, its baseline for the probes. */
  baseline: BucketCounts;
  /** Completed windows whose spans changed while they were read, so are rolled up again. */
  changed: number[];
}

/**
 * Rebuilds the windows of `range` as one generation, checked against the source: their spans are
 * counted before and after, and a window whose count changed while it was read, as when a late copy
 * moved a span between pages, is reported to be rolled up again. Once windows are whole their older
 * generations are deleted. A window left part-way, at `resume`, goes on with its generation.
 */
const rollUpWindows = async ({
  resume,
  ...params
}: Omit<RollUpParams, 'after'> & { resume?: WindowResume }): Promise<WindowsRolledUp> => {
  const { esClient, range, maxRows, signal } = params;
  const from = Date.parse(range.from);
  const before = resume
    ? { [String(from)]: resume.spans }
    : await countWindows(esClient, range, maxRows, signal);
  let rolled: RolledUp;
  let completedTo = Date.parse(range.to);
  let next: WindowResume | null = null;
  try {
    rolled = await rollUpRange({ ...params, after: resume?.afterKey });
  } catch (error) {
    if (!(error instanceof RollupBudgetError)) {
      throw error;
    }
    completedTo = error.completedTo;
    const { afterKey } = error;
    next = afterKey
      ? {
          window: iso(completedTo),
          afterKey,
          generation: params.generation,
          spans: before[String(completedTo)] ?? 0,
        }
      : null;
    rolled = { written: error.written, rows: 0, filled: true };
  }

  const baseline: BucketCounts = {};
  const changed: number[] = [];
  if (completedTo > from) {
    const completed = { from: range.from, to: iso(completedTo) };
    await deleteOlderGenerations(esClient, completed, params.generation, signal);
    const after = await countWindows(esClient, completed, maxRows, signal);
    for (let window = from; window < completedTo; window += WINDOW_MS) {
      const key = String(window);
      baseline[key] = before[key] ?? 0;
      if ((after[key] ?? 0) !== baseline[key]) {
        changed.push(window);
      }
    }
  }
  return { ...rolled, completedTo, resume: next, baseline, changed };
};

export interface RunMobileRequestsTaskParams {
  state: MobileRequestsTaskState;
  /** The task's API key, or `undefined` when it has none. */
  esClient: ElasticsearchClient | undefined;
  apiKeyId: string | null;
  internalClient: ElasticsearchClient;
  signal: AbortSignal;
  logger: Logger;
  now: number;
  retention: SessionsRetention;
}

/**
 * One run: rolls up the closed windows since the checkpoint, range by range, and runs again right
 * away while it hasn't caught up; a window the budget cut short goes on from its last rollup in the
 * next run. Once caught up it recounts the horizon for spans that changed since their windows were
 * rolled up, the newest half hour every 5 minutes and all of it hourly, slice by slice across runs,
 * and rolls such windows up again, which replaces their rollups. Failures are kept in the state
 * rather than thrown, so the status shows them, as do runs that keep making no progress; what was
 * rolled up before stays done.
 */
export const runMobileRequestsTask = async ({
  state,
  esClient,
  apiKeyId,
  internalClient,
  signal,
  logger,
  now,
  retention,
}: RunMobileRequestsTaskParams): Promise<{ state: MobileRequestsTaskState; runAt?: Date }> => {
  const at = iso(now);
  const { label, version } = MOBILE_REQUESTS_ROLLUPS;
  const logErrorChange = (message: string) => {
    if (state.lastError?.message !== message) {
      logger.warn(`Rolling up ${label} failed: ${message}`);
    }
  };
  if (!esClient) {
    logErrorChange(NO_API_KEY_MESSAGE);
    return { state: { ...state, lastRunAt: at, lastError: { message: NO_API_KEY_MESSAGE, at } } };
  }
  // Built by a newer Kibana, which owns the index template: left to the nodes that can.
  if (state.version != null && state.version > version) {
    const message = newerVersionMessage(state.version, version);
    logErrorChange(message);
    return { state: { ...state, lastRunAt: at, lastError: { message, at } } };
  }

  const started = Date.now();
  const withinBudget = () => Date.now() - started < RUN_BUDGET_MS;
  // Recounting stops here, so the rest of the run rolls up what it found.
  const withinCountBudget = () => Date.now() - started < RUN_BUDGET_MS * PROBE_COUNT_SHARE;
  // Distinct and increasing across runs: a later rebuild of a window replaces an earlier one.
  let rebuilds = 0;
  const nextGeneration = () => now * 1000 + ++rebuilds;
  let rebuild = state.version !== version;
  try {
    // Elasticsearch creates a week's index on the first write to it, so the template has to be in
    // place first, or that index takes dynamic mappings.
    if (
      rebuild ||
      !(await sessionsIndexTemplateExists(internalClient, MOBILE_REQUESTS_ROLLUPS, signal))
    ) {
      await putSessionsIndexTemplate(internalClient, MOBILE_REQUESTS_ROLLUPS, signal);
    }
    let oldestWeek = oldestSessionsWeek(
      await getSessionsIndices(esClient, MOBILE_REQUESTS_ROLLUPS, signal),
      MOBILE_REQUESTS_ROLLUPS.indexBase
    );
    // Having had weeks and having none now: the checkpoint stands for rollups that are gone.
    rebuild = rebuild || (oldestWeek === null && state.summariesFrom != null);
    const maxRows = await esqlMaxRows(internalClient, signal);
    const earliest = sessionsSummariesEarliest(retention, LATE_HORIZON_MS, now);
    const until = floorToWindow(now - SESSIONS_SYNC_DELAY_SECONDS * 1000);
    const lookback = Math.max(lookbackStart(now), earliest ?? -Infinity);
    const resumeFrom = rebuild || !state.checkpoint ? lookback : Date.parse(state.checkpoint);
    const from = floorToWindow(Math.max(resumeFrom, lookback));

    let windowCounts: BucketCounts = rebuild ? {} : { ...state.windowCounts };
    let resume = rebuild ? null : (state.resume ?? null);
    if (resume && Date.parse(resume.window) < lookback) {
      resume = null;
    }
    let cursor = from;
    let rangeMs = rebuild ? INITIAL_RANGE_MS : (state.rangeMs ?? INITIAL_RANGE_MS);
    let written = 0;
    let failure: unknown = null;
    let progressed = false;
    let budgetSpent = false;
    // Windows to roll up again before the run ends: those that changed while read, and the dirty.
    const dirty = new Set<number>();

    /** Rebuilds `range`, going on from `resumeAt` when it is the window a run left part-way. */
    const rollUp = async (range: RollupRange, resumeAt?: WindowResume) => {
      const rolled = await rollUpWindows({
        esClient,
        range,
        maxRows,
        signal,
        logger,
        withinBudget,
        generation: resumeAt?.generation ?? nextGeneration(),
        resume: resumeAt,
      });
      written += rolled.written;
      windowCounts = { ...windowCounts, ...rolled.baseline };
      rolled.changed.forEach((window) => dirty.add(window));
      resume = rolled.resume;
      progressed ||=
        rolled.completedTo > Date.parse(range.from) ||
        (rolled.resume !== null && rolled.resume.afterKey !== resumeAt?.afterKey);
      budgetSpent ||= rolled.completedTo < Date.parse(range.to);
      return rolled;
    };

    // A window a rebuild of late spans left part-way, behind the checkpoint, is finished first.
    const left = resume;
    if (left && Date.parse(left.window) < from) {
      const window = Date.parse(left.window);
      try {
        await rollUp({ from: left.window, to: iso(window + WINDOW_MS) }, left);
      } catch (error) {
        failure = error;
      }
    }

    while (failure === null && !budgetSpent && cursor < until && withinBudget()) {
      const resumeAt: WindowResume | null = resume;
      const resumesHere = resumeAt !== null && Date.parse(resumeAt.window) === cursor;
      const to = resumesHere ? cursor + WINDOW_MS : Math.min(cursor + rangeMs, until);
      let rolled: WindowsRolledUp;
      try {
        rolled = await rollUp(
          { from: iso(cursor), to: iso(to) },
          resumesHere && resumeAt ? resumeAt : undefined
        );
      } catch (error) {
        rangeMs = halved(rangeMs);
        failure = error;
        break;
      }
      cursor = rolled.completedTo;
      // Fewer pages per range when busy, fewer ranges when quiet.
      rangeMs =
        budgetSpent || rolled.filled
          ? halved(rangeMs)
          : rolled.rows < maxRows / 4
            ? Math.min(MAX_RANGE_MS, rangeMs * 2)
            : rangeMs;
    }
    const checkpoint = cursor;
    const caughtUp = checkpoint >= until;
    if (caughtUp && state.caughtUp !== true) {
      logger.info(`${label} caught up with the requests.`);
    }

    const horizonFrom = floorToWindow(checkpoint - LATE_HORIZON_MS);
    let {
      lastFullProbeAt = null,
      lastRecentProbeAt = null,
      fullProbeFrom = null,
    } = rebuild ? { lastFullProbeAt: at, lastRecentProbeAt: at, fullProbeFrom: null } : state;
    if (failure === null && caughtUp && !rebuild && !budgetSpent) {
      /** Marks the windows of `range` whose spans differ from their baseline as dirty. */
      const recount = async (range: RollupRange) => {
        const { dirty: grown, decayed } = findDirtyBuckets({
          trackedFromMs: Date.parse(range.from),
          sealedToMs: Date.parse(range.to),
          bucketMs: WINDOW_MS,
          baseline: windowCounts,
          actual: await countWindows(esClient, range, maxRows, signal),
        });
        grown.forEach(({ startMs }) => dirty.add(startMs));
        Object.keys(decayed).forEach((key) => dirty.add(Number(key)));
      };
      try {
        const recentDue =
          !lastRecentProbeAt || now - Date.parse(lastRecentProbeAt) >= RECENT_PROBE_INTERVAL_MS;
        if (recentDue && withinCountBudget()) {
          await recount({
            from: iso(Math.max(horizonFrom, floorToWindow(checkpoint - RECENT_PROBE_MS))),
            to: iso(checkpoint),
          });
          // Counted: what it found stays dirty until rolled up, by this run or the next probe.
          lastRecentProbeAt = at;
        }
        const fullDue =
          !lastFullProbeAt || now - Date.parse(lastFullProbeAt) >= FULL_PROBE_INTERVAL_MS;
        if (fullProbeFrom !== null || fullDue) {
          // The full probe goes on across runs, a slice of the horizon at a time.
          let sliceFrom = Math.max(
            horizonFrom,
            fullProbeFrom ? Date.parse(fullProbeFrom) : -Infinity
          );
          while (sliceFrom < checkpoint && withinCountBudget()) {
            const sliceTo = Math.min(sliceFrom + Math.max(1, maxRows) * WINDOW_MS, checkpoint);
            await recount({ from: iso(sliceFrom), to: iso(sliceTo) });
            sliceFrom = sliceTo;
          }
          if (sliceFrom >= checkpoint) {
            fullProbeFrom = null;
            lastFullProbeAt = at;
          } else {
            fullProbeFrom = iso(sliceFrom);
          }
        }
      } catch (error) {
        // A count that failed changes no baseline; the probes stay due.
        failure = error;
      }
    }

    // The dirty windows, oldest first; one that changes again while read is left for the probes.
    const toRollUpAgain = [...dirty].filter(
      (window) => window >= horizonFrom && window < checkpoint
    );
    if (failure === null && !budgetSpent && toRollUpAgain.length > 0) {
      let rolledUpAgain = 0;
      for (const range of rangesOfWindows(toRollUpAgain, rangeMs)) {
        if (!withinBudget()) {
          break;
        }
        try {
          const rolled = await rollUp(range);
          rolledUpAgain += (rolled.completedTo - Date.parse(range.from)) / WINDOW_MS;
        } catch (error) {
          failure = error;
        }
        if (failure !== null || budgetSpent) {
          break;
        }
      }
      logger.debug(
        `${label}: spans changed in ${toRollUpAgain.length} windows; rolled up ${rolledUpAgain} again${
          rolledUpAgain < toRollUpAgain.length ? ', the rest are left for the next run' : ''
        }.`
      );
    }

    // Out of time without a window or key further: a page takes longer than a run can wait.
    const stalled = failure === null && budgetSpent && !progressed;
    const stalledRuns = stalled ? (state.stalledRuns ?? 0) + 1 : 0;
    if (stalledRuns >= STALLED_RUNS) {
      failure = new Error(
        `No progress in ${stalledRuns} runs: a page of the window of ${
          resume?.window ?? iso(checkpoint)
        } takes longer than a run's ${RUN_BUDGET_MS / 1000}s.`
      );
    }

    if (failure === null && !stalled && state.lastError) {
      logger.info(`Rolling up ${label} works again.`);
    }
    if (rebuild || oldestWeek === null) {
      oldestWeek = oldestSessionsWeek(
        await getSessionsIndices(esClient, MOBILE_REQUESTS_ROLLUPS, signal),
        MOBILE_REQUESTS_ROLLUPS.indexBase
      );
    }
    const skippedAhead = state.checkpoint != null && from > Date.parse(state.checkpoint);
    const progress: MobileRequestsTaskState = {
      version,
      checkpoint: iso(checkpoint),
      rangeMs,
      caughtUp: (!rebuild && state.caughtUp === true) || caughtUp,
      lastRunAt: at,
      summariesFrom: oldestWeek === null ? null : iso(oldestWeek),
      lastWriteAt: written > 0 ? at : rebuild ? null : (state.lastWriteAt ?? null),
      summarizedFrom:
        rebuild || !state.checkpoint || skippedAhead ? iso(from) : (state.summarizedFrom ?? null),
      windowCounts: pruneBucketCounts(windowCounts, horizonFrom),
      resume,
      lastFullProbeAt,
      lastRecentProbeAt,
      fullProbeFrom,
      stalledRuns,
    };
    // Behind, or with a window left part-way: run again right away instead of waiting.
    const runAt = caughtUp && resume === null ? {} : { runAt: new Date() };
    if (failure !== null) {
      // What was rolled up is kept; the failure shows in the status until a run succeeds.
      const message = describeError(failure);
      const unauthorized = isResponseError(failure) && failure.statusCode === 401;
      logErrorChange(message);
      return {
        state: {
          ...progress,
          lastSuccessAt: state.lastSuccessAt ?? null,
          lastError: { message, at },
          apiKeyInvalid: unauthorized,
          failedApiKeyId: unauthorized ? apiKeyId : null,
        },
      };
    }
    if (stalled) {
      // Not a success, nor yet a failure: the next runs try again.
      return {
        state: {
          ...progress,
          lastSuccessAt: state.lastSuccessAt ?? null,
          lastError: state.lastError ?? null,
          apiKeyInvalid: false,
          failedApiKeyId: null,
        },
        ...runAt,
      };
    }
    return {
      state: {
        ...progress,
        lastSuccessAt: at,
        lastError: null,
        apiKeyInvalid: false,
        failedApiKeyId: null,
      },
      ...runAt,
    };
  } catch (error) {
    const message = describeError(error);
    const unauthorized = isResponseError(error) && error.statusCode === 401;
    logErrorChange(message);
    return {
      state: {
        ...state,
        // A rebuild that failed starts over.
        ...(rebuild
          ? {
              checkpoint: null,
              caughtUp: false,
              windowCounts: {},
              summarizedFrom: null,
              resume: null,
            }
          : {}),
        lastRunAt: at,
        lastError: { message, at },
        apiKeyInvalid: unauthorized,
        failedApiKeyId: unauthorized ? apiKeyId : null,
      },
    };
  }
};

/**
 * Registers the task that rolls up the mobile HTTP requests with ES|QL. Like the sessions tasks it
 * runs with the API key Task Manager granted on behalf of the user who enabled sessions, never as
 * the internal user, which only puts the index template. Its responses are written a page at a
 * time, so it is an ordinary task.
 */
export const registerMobileRequestsTask = ({
  core,
  logger,
  taskManager,
  getSettings,
}: {
  core: CoreSetup;
  logger: Logger;
  taskManager: TaskManagerSetupContract;
  /** The settings saved in the app over kibana.yml's; never fails. */
  getSettings: () => Promise<SessionsSettings>;
}): void => {
  taskManager.registerTaskDefinitions({
    [MOBILE_REQUESTS_TASK_TYPE]: {
      title: MOBILE_REQUESTS_ROLLUPS.taskTitle,
      description: MOBILE_REQUESTS_ROLLUPS.taskDescription,
      // A run starts no range or page after 45s; this only stops one stuck on a query.
      timeout: '5m',
      cost: TaskCost.Normal,
      stateSchemaByVersion: { 1: { schema: stateSchemaV1, up: (state) => state } },
      createTaskRunner: ({ taskInstance, signal, fakeRequest }) => ({
        run: async () => {
          const [coreStart] = await core.getStartServices();
          const { frequency, retention } = await getSettings();
          const result = await runMobileRequestsTask({
            state: taskInstance.state,
            esClient: fakeRequest
              ? coreStart.elasticsearch.client.asScoped(fakeRequest).asCurrentUser
              : undefined,
            apiKeyId: fakeRequest ? apiKeyIdOf(fakeRequest) : null,
            internalClient: coreStart.elasticsearch.client.asInternalUser,
            signal,
            logger,
            now: Date.now(),
            retention,
          });
          return withConfiguredInterval(result, taskInstance.schedule?.interval, frequency);
        },
      }),
    },
  });
};
