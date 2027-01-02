/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Readable } from 'stream';
import { finished } from 'stream/promises';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  diffStaleSessionIds,
  existingSessionCountsQuery,
  filterStaleSessionIds,
  findDirtyBuckets,
  floorToBucket,
  isHourlyProbeDue,
  isRecentProbeDue,
  mergeBucketCounts,
  pruneBucketCounts,
  rawSessionCountsQuery,
  reconcileDirtyBuckets,
  reconcileRecentBuckets,
  type BucketCounts,
  type BucketReconcileState,
} from './reconcile_buckets';
import { BROWSER_SESSIONS_PLATFORM, type BucketReconcileConfig } from './sessions_platforms';
import { bucketEventCountsQuery } from './summary_queries';
import { IDS_PER_QUERY } from './summarize_sessions';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const BUCKET_MS = 5 * MINUTE;
/** The logic under test, apart from the cadence the browser platform ships with. */
const CONFIG: BucketReconcileConfig = {
  bucketMs: BUCKET_MS,
  horizonMs: 2 * HOUR,
  probeIntervalMs: 5 * MINUTE,
  recentProbeIntervalMs: 10 * MINUTE,
  recentWindowMs: 30 * MINUTE,
  recentMinGain: 0.01,
  recentBudgetMs: 20_000,
  maxIngestLagMs: 3 * MINUTE,
};
const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const CHECKPOINT = Date.parse('2026-12-02T09:59:00.000Z');

const esqlResponse = (columns: string[], values: unknown[][]) => ({
  columns: columns.map((name) => ({ name, type: 'keyword' })),
  values,
});

const termsIdsOf = (filter?: Record<string, unknown>): string[] => {
  const terms = filter?.terms as Record<string, unknown> | undefined;
  const ids = terms?.['attributes.session.id'] ?? terms?.['session.id'];
  return Array.isArray(ids) ? ids.map(String) : [];
};

const createEsClient = (handler: (query: string, filter?: Record<string, unknown>) => unknown) => {
  const esqlQuery = jest.fn(
    async ({
      query,
      filter,
    }: {
      query: string;
      params?: Array<Record<string, string>>;
      filter?: Record<string, unknown>;
    }) => handler(query, filter)
  );
  // Summaries are written as a streamed bulk body, which the request has to read to the end.
  const bulk = jest.fn(async ({ bulkBody }: { bulkBody: Readable }) => {
    bulkBody.resume();
    await finished(bulkBody);
    return { errors: false, items: [] };
  });
  return {
    esClient: {
      esql: { query: esqlQuery },
      transport: { request: bulk },
    } as unknown as ElasticsearchClient,
    esqlQuery,
    bulk,
  };
};

describe('reconcile_buckets helpers', () => {
  it('aligns timestamps down to bucket boundaries', () => {
    expect(floorToBucket(Date.parse('2026-12-02T09:59:00.000Z'), BUCKET_MS)).toBe(
      Date.parse('2026-12-02T09:55:00.000Z')
    );
    expect(floorToBucket(Date.parse('2026-12-02T09:55:00.000Z'), BUCKET_MS)).toBe(
      Date.parse('2026-12-02T09:55:00.000Z')
    );
  });

  it('merges non-zero counts and prunes buckets older than the horizon', () => {
    const b0 = Date.parse('2026-12-02T07:50:00.000Z');
    const b1 = Date.parse('2026-12-02T09:00:00.000Z');
    const b2 = Date.parse('2026-12-02T09:05:00.000Z');

    const merged = mergeBucketCounts(
      { [String(b0)]: 10, [String(b1)]: 25 },
      { [String(b1)]: 5, [String(b2)]: 12, zero: 0 }
    );
    expect(merged).toEqual({
      [String(b0)]: 10,
      [String(b1)]: 30,
      [String(b2)]: 12,
    });

    expect(pruneBucketCounts(merged, b1)).toEqual({
      [String(b1)]: 30,
      [String(b2)]: 12,
    });
  });

  it('detects late arrivals including into previously quiet buckets and tracks decayed counts', () => {
    const b0 = Date.parse('2026-12-02T09:00:00.000Z');
    const b1 = Date.parse('2026-12-02T09:05:00.000Z');
    const b2 = Date.parse('2026-12-02T09:10:00.000Z');
    const b3 = Date.parse('2026-12-02T09:15:00.000Z');

    const baseline: BucketCounts = {
      [String(b0)]: 100, // unchanged
      // b1 was quiet (absent = 0), later gets 3 events
      [String(b2)]: 50, // shrank to 40 (e.g. deletion)
      [String(b3)]: 80, // grew to 95
    };
    const actual: BucketCounts = {
      [String(b0)]: 100,
      [String(b1)]: 3,
      [String(b2)]: 40,
      [String(b3)]: 95,
    };

    const result = findDirtyBuckets({
      trackedFromMs: b0,
      sealedToMs: b3 + BUCKET_MS,
      bucketMs: BUCKET_MS,
      baseline,
      actual,
    });

    expect(result.dirty).toEqual([
      { startMs: b1, actualCount: 3 },
      { startMs: b3, actualCount: 95 },
    ]);
    expect(result.decayed).toEqual({ [String(b2)]: 40 });
  });

  it('diffs stale session IDs across real-world RUM edge cases', () => {
    const stale = diffStaleSessionIds({
      rawCounts: [
        // Missing summary with real telemetry -> stale
        { service: 'shop', session: 'missing-backfill', eventCount: 32, replayStartCount: 0 },
        // Missing summary with only replay start (0 telemetry events) -> NOT stale
        { service: 'shop', session: 'replay-only', eventCount: 0, replayStartCount: 1 },
        // Existing summary completely up-to-date -> NOT stale
        { service: 'shop', session: 'unchanged', eventCount: 20, replayStartCount: 1 },
        // Existing summary gained late telemetry events -> stale
        { service: 'shop', session: 'late-events', eventCount: 25, replayStartCount: 0 },
        // Existing summary gained late replay start without new telemetry -> stale
        { service: 'shop', session: 'late-replay', eventCount: 15, replayStartCount: 1 },
        // Existing summary has higher eventCount (old session straddled rebuildFrom) -> NOT stale
        { service: 'shop', session: 'straddled-24h', eventCount: 10, replayStartCount: 0 },
        // Late replay start on a session straddling rebuildFrom -> NOT stale, as rebuilding it
        // would shrink the summary just to set has_replay
        { service: 'shop', session: 'straddled-replay', eventCount: 10, replayStartCount: 1 },
        // Shared session ID across two services: one unchanged, one grew -> stale
        { service: 'app-a', session: 'shared-sid', eventCount: 10, replayStartCount: 0 },
        { service: 'app-b', session: 'shared-sid', eventCount: 12, replayStartCount: 0 },
      ],
      existingCounts: [
        { service: 'shop', session: 'unchanged', eventCount: 20, hasReplay: true },
        { service: 'shop', session: 'late-events', eventCount: 20, hasReplay: false },
        { service: 'shop', session: 'late-replay', eventCount: 15, hasReplay: false },
        { service: 'shop', session: 'straddled-24h', eventCount: 40, hasReplay: false },
        { service: 'shop', session: 'straddled-replay', eventCount: 40, hasReplay: false },
        { service: 'app-a', session: 'shared-sid', eventCount: 10, hasReplay: false },
        { service: 'app-b', session: 'shared-sid', eventCount: 8, hasReplay: false },
      ],
    });

    expect(stale).toEqual(['missing-backfill', 'late-events', 'late-replay', 'shared-sid']);
  });

  it('builds ES|QL queries reusing platform filters and columnar KEEP', () => {
    const bucketQ = bucketEventCountsQuery(
      { changedFrom: '2026-12-02T08:00:00.000Z', changedTo: '2026-12-02T10:00:00.000Z' },
      BROWSER_SESSIONS_PLATFORM.events,
      BUCKET_MS
    );
    expect(bucketQ.query).toContain('BUCKET(@timestamp, 5 minutes)');
    expect(bucketQ.query).toContain('elastic.replay.event');

    const existingQ = existingSessionCountsQuery(`${BROWSER_SESSIONS_PLATFORM.indexBase}-*`, [
      's1',
      's2',
    ]);
    expect(existingQ.query).toContain(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`);
    expect(existingQ.query).toContain('KEEP service.name, session.id, event_count, has_replay');
    expect(existingQ.query).not.toContain('session.id IN');
    expect(existingQ.filter).toEqual({ terms: { 'session.id': ['s1', 's2'] } });

    const rawQ = rawSessionCountsQuery(
      { rebuildFrom: '2026-12-01T10:00:00.000Z', changedTo: '2026-12-02T09:59:00.000Z' },
      ['s1'],
      BROWSER_SESSIONS_PLATFORM.events
    );
    expect(rawQ.query).toContain('elastic.replay.start');
    expect(rawQ.query).toContain('replay_start_count = COUNT(*) WHERE is_replay_start');
    expect(rawQ.query).not.toContain('attributes.session.id IN');
    expect(rawQ.filter).toEqual({ terms: { 'attributes.session.id': ['s1'] } });
  });
});

type Rows = unknown[][];
type RowsOf = Rows | ((query: string, ids: string[]) => Rows);

/** What the fake ES|QL answers each of the reconcile's queries with; empty when left out. */
interface EsqlAnswers {
  /** `[events, bucket start]` of the bucket count query. */
  buckets?: Array<[number, number]>;
  changed?: number | (() => number);
  ids?: string[] | (() => string[]);
  /** `[service.name, session.id, event_count, has_replay]` of the summaries. */
  existing?: RowsOf;
  /** `[event_count, replay_start_count, service, session]` of the raw events. */
  raw?: RowsOf;
  /** `[service, session, start_time, end_time, event_count, page_view_count]` of the summary query. */
  summaries?: Rows;
  /** Called with the kind of each query as it is answered. */
  onAsk?: (kind: string) => void;
}

const rowsOf = (rows: RowsOf | undefined, query: string, ids: string[]): Rows =>
  typeof rows === 'function' ? rows(query, ids) : (rows ?? []);

/** A fake ES|QL that answers each kind of query, recording the kinds asked and the summary queries. */
const fakeEs = (answers: EsqlAnswers) => {
  const asked = {
    kinds: [] as string[],
    push(kind: string) {
      this.kinds.push(kind);
      answers.onAsk?.(kind);
    },
  };
  const summaryBatches: string[][] = [];
  const client = createEsClient((query, filter) => {
    const filterIds = termsIdsOf(filter);
    if (query.includes('BUCKET(@timestamp')) {
      asked.push('buckets');
      return esqlResponse(
        ['events', 'bucket'],
        (answers.buckets ?? []).map(([events, startMs]) => [
          events,
          new Date(startMs).toISOString(),
        ])
      );
    }
    if (query.includes('COUNT_DISTINCT')) {
      asked.push('changed');
      const { changed = 0 } = answers;
      return esqlResponse(['sessions'], [[typeof changed === 'function' ? changed() : changed]]);
    }
    if (query.includes('VALUES(session_id)')) {
      asked.push('ids');
      const { ids = [] } = answers;
      return esqlResponse(
        ['session_ids', 'bucket'],
        [[typeof ids === 'function' ? ids() : ids, '000']]
      );
    }
    if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
      asked.push('existing');
      return esqlResponse(
        ['service.name', 'session.id', 'event_count', 'has_replay'],
        rowsOf(answers.existing, query, filterIds)
      );
    }
    if (!query.includes('FORK') && query.includes('replay_start_count = COUNT(*)')) {
      asked.push('raw');
      return esqlResponse(
        ['event_count', 'replay_start_count', 'service', 'session'],
        rowsOf(answers.raw, query, filterIds)
      );
    }
    asked.push('summary');
    summaryBatches.push(filterIds);
    return esqlResponse(
      ['service', 'session', 'start_time', 'end_time', 'event_count', 'page_view_count'],
      answers.summaries ?? []
    );
  });
  return { ...client, asked: asked.kinds, summaryBatches };
};

describe('reconcileDirtyBuckets', () => {
  const signal = new AbortController().signal;
  const logger = loggingSystemMock.createLogger();
  const b1 = Date.parse('2026-12-02T09:10:00.000Z');
  const b2 = Date.parse('2026-12-02T09:15:00.000Z');
  const probedBefore = new Date(NOW - 10 * MINUTE).toISOString();

  const reconcile = (
    esClient: ElasticsearchClient,
    state: BucketReconcileState,
    overrides: Partial<Parameters<typeof reconcileDirtyBuckets>[0]> = {}
  ) =>
    reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state,
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
      ...overrides,
    });

  it('seeds bucket counts on first run without rebuilding any sessions', async () => {
    const seededBucket = Date.parse('2026-12-02T09:00:00.000Z');
    const { esClient, esqlQuery, bulk } = fakeEs({ buckets: [[120, seededBucket]] });

    const res = await reconcile(esClient, {});

    expect(res).toEqual(
      expect.objectContaining({ dirtyBuckets: 0, rebuiltSessions: 0, finished: true })
    );
    expect(res.state.bucketCounts).toEqual({ [String(seededBucket)]: 120 });
    expect(res.state.bucketTrackedFrom).toBe(
      new Date(floorToBucket(CHECKPOINT - 2 * HOUR, BUCKET_MS)).toISOString()
    );
    expect(esqlQuery).toHaveBeenCalledTimes(1);
    expect(bulk).not.toHaveBeenCalled();
    // Both probes count from the seed, so neither runs again right away.
    expect(res.state.lastReconcileProbeAt).toBe(new Date(NOW).toISOString());
    expect(res.state.lastRecentProbeAt).toBe(new Date(NOW).toISOString());
  });

  it('skips probing when called within probeIntervalMs', async () => {
    const { esClient, esqlQuery } = fakeEs({});

    const res = await reconcile(esClient, {
      bucketCounts: { [String(Date.parse('2026-12-02T09:00:00.000Z'))]: 50 },
      bucketTrackedFrom: new Date(CHECKPOINT - HOUR).toISOString(),
      lastReconcileProbeAt: new Date(NOW - 2 * MINUTE).toISOString(),
    });

    expect(esqlQuery).not.toHaveBeenCalled();
    expect(res).toEqual(
      expect.objectContaining({ probed: false, dirtyBuckets: 0, finished: true })
    );
  });

  it('rebuilds only missing/stale sessions inside a dirty bucket and skips unchanged ones', async () => {
    const { esClient, bulk, summaryBatches } = fakeEs({
      // The first bucket grew from 100, the second is unchanged.
      buckets: [
        [150, b1],
        [80, b2],
      ],
      changed: 3,
      ids: ['s-unchanged', 's-late', 's-new'],
      existing: [
        ['storefront-web', 's-unchanged', 20, false],
        ['storefront-web', 's-late', 10, false],
      ],
      raw: [
        [20, 0, 'storefront-web', 's-unchanged'], // unchanged
        [15, 0, 'storefront-web', 's-late'], // grew
        [35, 0, 'storefront-web', 's-new'], // missing
      ],
      summaries: [
        ['storefront-web', 's-late', '2026-12-02T09:10:00.000Z', '2026-12-02T09:30:00.000Z', 15, 4],
        ['storefront-web', 's-new', '2026-12-02T09:10:05.000Z', '2026-12-02T09:35:00.000Z', 35, 25],
      ],
    });

    const recentBefore = new Date(NOW - 3 * MINUTE).toISOString();
    const res = await reconcile(esClient, {
      bucketCounts: { [String(b1)]: 100, [String(b2)]: 80 },
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
      lastRecentProbeAt: recentBefore,
    });

    expect(res).toEqual(
      expect.objectContaining({ probed: true, dirtyBuckets: 1, rebuiltSessions: 2, finished: true })
    );
    expect(res.state.bucketCounts?.[String(b1)]).toBe(150);
    expect(res.state.lastReconcileProbeAt).toBe(new Date(NOW).toISOString());
    // The recent probe keeps its own time: the hourly one may not have reached the newest buckets.
    expect(res.state.lastRecentProbeAt).toBe(recentBefore);
    // The summary query rebuilds the late and the missing session, not the unchanged one.
    expect(summaryBatches).toEqual([['s-late', 's-new']]);
    expect(bulk).toHaveBeenCalledTimes(1);
  });

  it('writes nothing and advances baseline when a dirty bucket has 0 stale sessions (count-vs-fetch race)', async () => {
    const { esClient, bulk } = fakeEs({
      buckets: [[101, b1]],
      changed: 1,
      ids: ['s1'],
      existing: [['storefront-web', 's1', 21, false]],
      raw: [[21, 0, 'storefront-web', 's1']],
    });

    const res = await reconcile(esClient, {
      bucketCounts: { [String(b1)]: 100 },
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: null,
    });

    expect(res).toEqual(
      expect.objectContaining({ dirtyBuckets: 1, rebuiltSessions: 0, finished: true })
    );
    expect(res.state.bucketCounts?.[String(b1)]).toBe(101);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('splits diff batches in half when ES|QL hits maxRows to avoid silent truncation', async () => {
    const both = (ids: string[]) => ids.includes('s1') && ids.includes('s2');
    const { esClient, asked } = fakeEs({
      // A batch of both ids fills the 10 rows, as they span several services; alone, each fits.
      existing: (_query, ids) =>
        ids.includes('s1') ? [['app-a', 's1', 10, false]] : [['app-b', 's2', 10, false]],
      raw: (_query, ids) =>
        both(ids)
          ? Array.from({ length: 10 }, (_, idx) => [10, 0, `svc-${idx}`, idx < 5 ? 's1' : 's2'])
          : ids.includes('s1')
            ? [[10, 0, 'app-a', 's1']]
            : [[15, 0, 'app-b', 's2']],
    });

    const diff = await filterStaleSessionIds({
      platform: BROWSER_SESSIONS_PLATFORM,
      esClient,
      window: { rebuildFrom: '2026-12-01T10:00:00.000Z', changedTo: '2026-12-02T09:59:00.000Z' },
      ids: ['s1', 's2'],
      signal,
      concurrency: 1,
      maxRows: 10,
      stopAt: Date.now() + 60_000,
    });

    expect(diff).toEqual({ staleIds: ['s2'], finished: true });
    // The batch of 2 (sessionsPerQuery(10)) filled maxRows, then went again as 2 batches of 1.
    expect(asked.filter((kind) => kind === 'raw')).toHaveLength(3);
  });

  it('counts the probe against the run budget, so a slow probe leaves the buckets for the next run', async () => {
    // The bucket count query takes the whole 45s budget.
    let clock = NOW;
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const { esClient } = fakeEs({
      buckets: [
        [50, b1],
        [60, b2],
      ],
      onAsk: (kind) => {
        if (kind === 'buckets') {
          clock += 45_000;
        }
      },
    });

    try {
      const res = await reconcile(esClient, {
        bucketCounts: { [String(b1)]: 10, [String(b2)]: 10 },
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: probedBefore,
      });

      expect(res).toEqual(expect.objectContaining({ finished: false, dirtyBuckets: 2 }));
      expect(res.state.lastReconcileProbeAt).toBe(probedBefore);
    } finally {
      dateNow.mockRestore();
    }
  });

  it('leaves unfinished buckets dirty and probe timestamp unset when budget runs out', async () => {
    const { esClient } = fakeEs({
      buckets: [
        [50, b1],
        [60, b2],
      ],
    });

    const res = await reconcile(
      esClient,
      {
        bucketCounts: { [String(b1)]: 10, [String(b2)]: 10 },
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: probedBefore,
      },
      { budgetMs: 0 }
    );

    expect(res).toEqual(expect.objectContaining({ finished: false, dirtyBuckets: 2 }));
    // Neither bucket updated and lastReconcileProbeAt stayed old so the next run resumes immediately.
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 10, [String(b2)]: 10 });
    expect(res.state.lastReconcileProbeAt).toBe(probedBefore);
  });

  it('deduplicates multi-bucket sessions across dirty buckets so each session is rebuilt once per run', async () => {
    const { esClient, bulk, summaryBatches } = fakeEs({
      buckets: [
        [20, b1],
        [20, b2],
      ],
      changed: 1,
      ids: ['s-long'],
      raw: [[40, 0, 'storefront-web', 's-long']],
      summaries: [
        [
          'storefront-web',
          's-long',
          '2026-12-02T09:10:00.000Z',
          '2026-12-02T09:19:00.000Z',
          40,
          10,
        ],
      ],
    });

    const res = await reconcile(esClient, {
      bucketCounts: {},
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
    });

    expect(res).toEqual(expect.objectContaining({ dirtyBuckets: 2, rebuiltSessions: 1 }));
    expect(summaryBatches).toHaveLength(1);
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 20, [String(b2)]: 20 });
  });

  it('diffs a session again in a later bucket even when an earlier one found it up to date', async () => {
    // Each bucket rebuilds from its own start, so an earlier diff may not have covered all of it.
    const { esClient, asked } = fakeEs({
      buckets: [
        [20, b1],
        [20, b2],
      ],
      changed: 1,
      ids: ['s-long'],
      raw: [[40, 0, 'storefront-web', 's-long']],
      existing: [['storefront-web', 's-long', 40, false]],
    });

    await reconcile(esClient, {
      bucketCounts: {},
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
    });

    expect(asked.filter((kind) => kind === 'raw')).toHaveLength(2);
  });

  it('diffs a busy bucket one id range at a time instead of holding all of its ids', async () => {
    let idRanges = 0;
    const { esClient, asked } = fakeEs({
      buckets: [[150, b1]],
      // More sessions than one id query returns, so the bucket's ids come in two ranges.
      changed: IDS_PER_QUERY + 1,
      ids: () => [`s-${++idRanges}`],
    });

    const res = await reconcile(esClient, {
      bucketCounts: { [String(b1)]: 100 },
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
    });

    expect(res.finished).toBe(true);
    // Each range is diffed before the next one is queried.
    expect(asked.filter((kind) => kind === 'ids' || kind === 'existing')).toEqual([
      'ids',
      'existing',
      'ids',
      'existing',
    ]);
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 150 });
  });
});

describe('reconcileRecentBuckets', () => {
  const signal = new AbortController().signal;
  const logger = loggingSystemMock.createLogger();
  // The newest sealed bucket is 09:50 (checkpoint 09:59), so the half hour holds 09:25 to 09:50.
  const r0 = Date.parse('2026-12-02T09:40:00.000Z');
  const r1 = Date.parse('2026-12-02T09:45:00.000Z');
  const r2 = Date.parse('2026-12-02T09:50:00.000Z');
  const tracked = { bucketTrackedFrom: '2026-12-02T08:00:00.000Z' };
  const at = new Date(NOW).toISOString();

  const recent = (
    esClient: ElasticsearchClient,
    state: BucketReconcileState,
    overrides: Partial<Parameters<typeof reconcileRecentBuckets>[0]> = {}
  ) =>
    reconcileRecentBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state,
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 20_000,
      concurrency: 2,
      logger,
      signal,
      ...overrides,
    });

  const paramsOf = (esqlQuery: jest.Mock, marker: string): Array<Record<string, string>> =>
    esqlQuery.mock.calls
      .map(([request]) => request)
      .filter(({ query }) => query.includes(marker))
      .map(({ params }) => Object.assign({}, ...params));

  it('recounts the newest half hour and takes, newest first, the buckets that gained 1%', async () => {
    const { esClient, esqlQuery, bulk } = fakeEs({
      buckets: [
        [1005, r0],
        [101, r1],
        [7, r2],
      ],
    });

    const res = await recent(esClient, {
      ...tracked,
      bucketCounts: { [String(r0)]: 1000, [String(r1)]: 100 },
    });

    expect(paramsOf(esqlQuery, 'BUCKET(@timestamp')).toEqual([
      { changed_from: '2026-12-02T09:25:00.000Z', changed_to: '2026-12-02T09:55:00.000Z' },
    ]);
    // 09:50 had nothing when it was counted, so any event is late; 09:45 gained 1%; 09:40 gained
    // only 0.5%, which waits for more or for the hourly probe.
    expect(paramsOf(esqlQuery, 'COUNT_DISTINCT').map(({ changed_from: from }) => from)).toEqual([
      new Date(r2).toISOString(),
      new Date(r1).toISOString(),
    ]);
    expect(res).toEqual(
      expect.objectContaining({ probed: true, dirtyBuckets: 2, skippedBuckets: 0, finished: true })
    );
    expect(res.state.bucketCounts).toEqual({
      [String(r0)]: 1000,
      [String(r1)]: 101,
      [String(r2)]: 7,
    });
    expect(res.state.lastRecentProbeAt).toBe(at);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('rebuilds every bucket from the oldest dirty one, and checks a session once', async () => {
    const { esClient, esqlQuery, asked } = fakeEs({
      buckets: [
        [20, r1],
        [20, r2],
      ],
      changed: 1,
      ids: ['s-long'],
      raw: [[40, 0, 'storefront-web', 's-long']],
      existing: [['storefront-web', 's-long', 40, false]],
    });

    const res = await recent(esClient, { ...tracked, bucketCounts: {} });

    // Up to date when the newest bucket checked it, so the older bucket doesn't diff it again.
    expect(asked.filter((kind) => kind === 'raw')).toHaveLength(1);
    expect(paramsOf(esqlQuery, 'replay_start_count = COUNT(*)')[0].rebuild_from).toBe(
      new Date(r1 - 24 * HOUR).toISOString()
    );
    expect(res.state.bucketCounts).toEqual({ [String(r1)]: 20, [String(r2)]: 20 });
  });

  it('leaves a bucket too busy to diff in its budget to the hourly probe', async () => {
    const { esClient, asked } = fakeEs({
      buckets: [[150, r2]],
      // 20 s at 1,000 sessions a second for each of 2 queries at once is 40,000.
      changed: 40_001,
    });

    const res = await recent(esClient, { ...tracked, bucketCounts: { [String(r2)]: 100 } });

    expect(asked).not.toContain('ids');
    expect(res).toEqual(expect.objectContaining({ dirtyBuckets: 1, skippedBuckets: 1 }));
    expect(res.state.bucketCounts).toEqual({ [String(r2)]: 100 });
    expect(res.state.lastRecentProbeAt).toBe(at);
  });

  it('advances its time even when its budget cuts it short, leaving the buckets dirty', async () => {
    const { esClient, asked } = fakeEs({ buckets: [[150, r2]] });

    const res = await recent(
      esClient,
      { ...tracked, bucketCounts: { [String(r2)]: 100 }, lastRecentProbeAt: null },
      { budgetMs: 0 }
    );

    expect(asked).toEqual(['buckets']);
    expect(res).toEqual(expect.objectContaining({ dirtyBuckets: 1, finished: false }));
    expect(res.state.bucketCounts).toEqual({ [String(r2)]: 100 });
    expect(res.state.lastRecentProbeAt).toBe(at);
  });

  it('keeps its time when no bucket of the half hour is sealed and tracked yet, to try next run', async () => {
    const { esClient, esqlQuery } = fakeEs({});
    const before = new Date(NOW - 11 * MINUTE).toISOString();

    const res = await recent(esClient, {
      bucketTrackedFrom: new Date(r2 + BUCKET_MS).toISOString(),
      bucketCounts: {},
      lastRecentProbeAt: before,
    });

    expect(esqlQuery).not.toHaveBeenCalled();
    expect(res).toEqual(expect.objectContaining({ probed: false, dirtyBuckets: 0 }));
    expect(res.state.lastRecentProbeAt).toBe(before);
  });

  it('goes on to the next bucket after leaving a busy one, with less time to diff it in', async () => {
    let clock = NOW;
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    // 20 s at 1,000 sessions a second for each of 2 queries at once is 40,000. Counting 09:50 takes
    // 3 s, so its 39,000 no longer fit; 09:45 has 5.
    const sessions = [39_000, 5];
    const { esClient, asked } = fakeEs({
      buckets: [
        [150, r1],
        [150, r2],
      ],
      changed: () => {
        clock += 3_000;
        return sessions.shift() ?? 0;
      },
      ids: ['s-1'],
      raw: [[150, 0, 'storefront-web', 's-1']],
      existing: [['storefront-web', 's-1', 150, false]],
    });

    try {
      const res = await recent(esClient, {
        ...tracked,
        bucketCounts: { [String(r1)]: 100, [String(r2)]: 100 },
      });

      expect(asked.filter((kind) => kind === 'ids')).toHaveLength(1);
      expect(res).toEqual(
        expect.objectContaining({ dirtyBuckets: 2, skippedBuckets: 1, finished: true })
      );
      // The busy one keeps its baseline for the hourly probe.
      expect(res.state.bucketCounts).toEqual({ [String(r1)]: 150, [String(r2)]: 100 });
    } finally {
      dateNow.mockRestore();
    }
  });

  it('stops, rather than skipping, when its session count takes the rest of its budget', async () => {
    let clock = NOW;
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const { esClient } = fakeEs({
      buckets: [[150, r2]],
      changed: () => {
        clock += 20_000;
        return 5;
      },
    });

    try {
      const res = await recent(esClient, { ...tracked, bucketCounts: { [String(r2)]: 100 } });

      expect(res).toEqual(expect.objectContaining({ skippedBuckets: 0, finished: false }));
      expect(res.state.bucketCounts).toEqual({ [String(r2)]: 100 });
      expect(res.state.lastRecentProbeAt).toBe(at);
    } finally {
      dateNow.mockRestore();
    }
  });
});

describe('isHourlyProbeDue', () => {
  const tracked = { bucketTrackedFrom: '2026-12-02T08:00:00.000Z' };
  const ago = (ms: number) => new Date(NOW - ms).toISOString();

  it('is due once tracking has started and its interval has passed', () => {
    expect(isHourlyProbeDue({}, CONFIG, NOW)).toBe(false);
    expect(isHourlyProbeDue(tracked, CONFIG, NOW)).toBe(true);
    expect(
      isHourlyProbeDue({ ...tracked, lastReconcileProbeAt: ago(4 * MINUTE) }, CONFIG, NOW)
    ).toBe(false);
    expect(
      isHourlyProbeDue({ ...tracked, lastReconcileProbeAt: ago(5 * MINUTE) }, CONFIG, NOW)
    ).toBe(true);
  });
});

describe('isRecentProbeDue', () => {
  const tracked = { bucketTrackedFrom: '2026-12-02T08:00:00.000Z' };
  const ago = (ms: number) => new Date(NOW - ms).toISOString();

  it('is due once tracking has started and its interval has passed', () => {
    expect(isRecentProbeDue({}, CONFIG, NOW)).toBe(false);
    expect(isRecentProbeDue(tracked, CONFIG, NOW)).toBe(true);
    expect(isRecentProbeDue({ ...tracked, lastRecentProbeAt: ago(9 * MINUTE) }, CONFIG, NOW)).toBe(
      false
    );
    expect(isRecentProbeDue({ ...tracked, lastRecentProbeAt: ago(10 * MINUTE) }, CONFIG, NOW)).toBe(
      true
    );
  });
});
