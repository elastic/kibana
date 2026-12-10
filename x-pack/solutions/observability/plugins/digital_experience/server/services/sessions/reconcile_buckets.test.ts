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
  mergeBucketCounts,
  nextSyncDelay,
  pruneBucketCounts,
  rawSessionCountsQuery,
  reconcileDirtyBuckets,
  type BucketCounts,
  type BucketReconcileState,
  type SyncDelayState,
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
};
const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const CHECKPOINT = Date.parse('2026-12-02T09:59:00.000Z');

const esqlResponse = (columns: string[], values: unknown[][]) => ({
  columns: columns.map((name) => ({ name, type: 'keyword' })),
  values,
});

const createEsClient = (handler: (query: string) => unknown) => {
  const esqlQuery = jest.fn(async ({ query }: { query: string }) => handler(query));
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

    const rawQ = rawSessionCountsQuery(
      { rebuildFrom: '2026-12-01T10:00:00.000Z', changedTo: '2026-12-02T09:59:00.000Z' },
      ['s1'],
      BROWSER_SESSIONS_PLATFORM.events
    );
    expect(rawQ.query).toContain('elastic.replay.start');
    expect(rawQ.query).toContain('replay_start_count = COUNT(*) WHERE is_replay_start');
  });
});

type Rows = unknown[][];
type RowsOf = Rows | ((query: string) => Rows);

/** What the fake ES|QL answers each of the reconcile's queries with; empty when left out. */
interface EsqlAnswers {
  /** `[events, bucket start]` of the bucket count query. */
  buckets?: Array<[number, number]>;
  changed?: number;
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

const rowsOf = (rows: RowsOf | undefined, query: string): Rows =>
  typeof rows === 'function' ? rows(query) : (rows ?? []);

/** A fake ES|QL that answers each kind of query, recording the kinds asked and the summary queries. */
const fakeEs = (answers: EsqlAnswers) => {
  const asked = {
    kinds: [] as string[],
    push(kind: string) {
      this.kinds.push(kind);
      answers.onAsk?.(kind);
    },
  };
  const summaryQueries: string[] = [];
  const client = createEsClient((query) => {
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
      return esqlResponse(['sessions'], [[answers.changed ?? 0]]);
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
        rowsOf(answers.existing, query)
      );
    }
    if (!query.includes('FORK') && query.includes('replay_start_count = COUNT(*)')) {
      asked.push('raw');
      return esqlResponse(
        ['event_count', 'replay_start_count', 'service', 'session'],
        rowsOf(answers.raw, query)
      );
    }
    asked.push('summary');
    summaryQueries.push(query);
    return esqlResponse(
      ['service', 'session', 'start_time', 'end_time', 'event_count', 'page_view_count'],
      answers.summaries ?? []
    );
  });
  return { ...client, asked: asked.kinds, summaryQueries };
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
      expect.objectContaining({ dirtyBuckets: 0, probedEvents: 0, finished: true })
    );
  });

  it('rebuilds only missing/stale sessions inside a dirty bucket and skips unchanged ones', async () => {
    const { esClient, bulk, summaryQueries } = fakeEs({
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

    const res = await reconcile(esClient, {
      bucketCounts: { [String(b1)]: 100, [String(b2)]: 80 },
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
    });

    // The probe counted 150 + 80 events, of which the 50 the first bucket grew by came late.
    expect(res).toEqual(
      expect.objectContaining({
        dirtyBuckets: 1,
        probedEvents: 230,
        lateEvents: 50,
        rebuiltSessions: 2,
        finished: true,
      })
    );
    expect(res.state.bucketCounts?.[String(b1)]).toBe(150);
    expect(res.state.lastReconcileProbeAt).toBe(new Date(NOW).toISOString());
    // The summary query rebuilds the late and the missing session, not the unchanged one.
    expect(summaryQueries).toHaveLength(1);
    expect(summaryQueries[0]).toContain('s-late');
    expect(summaryQueries[0]).toContain('s-new');
    expect(summaryQueries[0]).not.toContain('s-unchanged');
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
    const both = (query: string) => query.includes('"s1"') && query.includes('"s2"');
    const { esClient, asked } = fakeEs({
      // A batch of both ids fills the 10 rows, as they span several services; alone, each fits.
      existing: (query) =>
        query.includes('"s1"') ? [['app-a', 's1', 10, false]] : [['app-b', 's2', 10, false]],
      raw: (query) =>
        both(query)
          ? Array.from({ length: 10 }, (_, idx) => [10, 0, `svc-${idx}`, idx < 5 ? 's1' : 's2'])
          : query.includes('"s1"')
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

  it('carries the late events of the buckets a cut-short probe finished into the resumed one', async () => {
    // The first bucket's check takes the whole budget, so the probe stops before the second.
    let clock = NOW;
    let slow = true;
    const dateNow = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const { esClient } = fakeEs({
      buckets: [
        [50, b1],
        [60, b2],
      ],
      onAsk: (kind) => {
        if (kind === 'changed' && slow) {
          clock += 45_000;
        }
      },
    });

    try {
      const cut = await reconcile(esClient, {
        bucketCounts: { [String(b1)]: 10, [String(b2)]: 10 },
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: probedBefore,
      });
      expect(cut).toEqual(expect.objectContaining({ finished: false, dirtyBuckets: 2 }));
      expect(cut.state).toEqual(
        expect.objectContaining({
          bucketCounts: { [String(b1)]: 50, [String(b2)]: 10 },
          lateEventsCarried: 40,
        })
      );

      // The resumed probe no longer sees the first bucket's 40 late events, so it adds them.
      slow = false;
      const resumed = await reconcile(esClient, cut.state);
      expect(resumed).toEqual(
        expect.objectContaining({
          finished: true,
          dirtyBuckets: 1,
          probedEvents: 110,
          lateEvents: 90,
        })
      );
      expect(resumed.state).not.toHaveProperty('lateEventsCarried');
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
    expect(res.state).not.toHaveProperty('bucketsProbedTo');
  });

  it('deduplicates multi-bucket sessions across dirty buckets so each session is rebuilt once per run', async () => {
    const { esClient, bulk, summaryQueries } = fakeEs({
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
    expect(summaryQueries).toHaveLength(1);
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 20, [String(b2)]: 20 });
  });

  it('measures the late share over the buckets from measureFromMs only', async () => {
    const { esClient } = fakeEs({
      buckets: [
        [150, b1],
        [90, b2],
      ],
    });

    const res = await reconcile(
      esClient,
      {
        bucketCounts: { [String(b1)]: 100, [String(b2)]: 80 },
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: probedBefore,
      },
      { measureFromMs: b2 }
    );

    // Both buckets are dirty, but only the one counted since the wait changed is measured.
    expect(res).toEqual(
      expect.objectContaining({ dirtyBuckets: 2, probedEvents: 90, lateEvents: 10 })
    );
  });

  it('measures only the buckets sealed since the last finished probe, and still rebuilds the rest', async () => {
    const { esClient } = fakeEs({
      buckets: [
        [150, b1],
        [102, b2],
      ],
    });

    const res = await reconcile(esClient, {
      bucketCounts: { [String(b1)]: 100, [String(b2)]: 100 },
      bucketTrackedFrom: new Date(b1).toISOString(),
      lastReconcileProbeAt: probedBefore,
      bucketsProbedTo: new Date(b2).toISOString(),
    });

    // The last probe judged b1 already: its late events are rebuilt but count once, back then.
    // Counting them again, against the total of every bucket, made the share a third too small.
    expect(res).toEqual(
      expect.objectContaining({
        finished: true,
        dirtyBuckets: 2,
        probedEvents: 102,
        lateEvents: 2,
      })
    );
    expect(res.state.bucketsProbedTo).toBe('2026-12-02T09:55:00.000Z');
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

describe('nextSyncDelay', () => {
  const at = { now: NOW, checkpoint: new Date(CHECKPOINT).toISOString(), horizonMs: 2 * HOUR };
  const base: SyncDelayState = {
    syncDelaySeconds: 60,
    lateProbeStreak: 0,
    syncDelaySince: null,
    lateShareBeforeStep: null,
    syncDelayCeilingSeconds: null,
    syncDelayCeilingUntil: null,
  };
  // A raise whose buckets now span the horizon, so the check is due.
  const raised: SyncDelayState = {
    ...base,
    syncDelaySeconds: 300,
    lateShareBeforeStep: 0.04,
    syncDelaySince: new Date(CHECKPOINT - 2 * HOUR).toISOString(),
  };
  // 4% of events late, 2%, 0.2%, and none.
  const late = { probedEvents: 10_000, lateEvents: 400 };
  const halved = { probedEvents: 10_000, lateEvents: 200 };
  const stragglers = { probedEvents: 10_000, lateEvents: 20 };
  const clean = { probedEvents: 10_000, lateEvents: 0 };

  it('waits one step longer after two probes in a row with at least 1% of events late', () => {
    const first = nextSyncDelay(base, late, at);
    expect(first).toEqual({ state: { ...base, lateProbeStreak: 1 }, change: null });

    expect(nextSyncDelay(first.state, late, at)).toEqual({
      state: {
        ...base,
        syncDelaySeconds: 300,
        syncDelaySince: at.checkpoint,
        lateShareBeforeStep: 0.04,
      },
      change: 'longer',
    });
  });

  it('counts a share below 1% as on time, however many buckets it touches', () => {
    expect(
      nextSyncDelay(
        { ...base, lateProbeStreak: 1 },
        { probedEvents: 1_000_000, lateEvents: 500 },
        at
      )
    ).toEqual({ state: { ...base, lateProbeStreak: -1 }, change: null });
  });

  it('leaves a raise alone until the buckets counted since span the horizon', () => {
    const recent = { ...raised, syncDelaySince: new Date(CHECKPOINT - HOUR).toISOString() };

    // Events later than an hour haven't reached those buckets yet, so they can't tell.
    expect(nextSyncDelay(recent, clean, at)).toEqual({ state: recent, change: null });
    expect(nextSyncDelay(recent, late, at)).toEqual({ state: recent, change: null });
  });

  it('keeps a raised wait once the late share has at least halved', () => {
    expect(nextSyncDelay(raised, halved, at)).toEqual({
      state: { ...raised, lateShareBeforeStep: null, lateProbeStreak: 1 },
      change: null,
    });
  });

  it('keeps a raised wait once under 1% of events are late, even if the share did not halve', () => {
    // 1.5% raised it, and 0.9% is late now: on time, as everywhere else.
    expect(
      nextSyncDelay(
        { ...raised, lateShareBeforeStep: 0.015 },
        { probedEvents: 10_000, lateEvents: 90 },
        at
      )
    ).toEqual({
      state: { ...raised, lateShareBeforeStep: null, lateProbeStreak: -1 },
      change: null,
    });
  });

  it('goes back when waiting longer did not make fewer events late, and stays below that for a day', () => {
    const reverted = nextSyncDelay(raised, late, at);

    expect(reverted).toEqual({
      state: {
        ...base,
        syncDelaySince: at.checkpoint,
        syncDelayCeilingSeconds: 300,
        syncDelayCeilingUntil: new Date(NOW + 24 * HOUR).toISOString(),
      },
      change: 'reverted',
    });
    // Still late, but 5 minutes did not help, so it stays at 1 minute.
    const again = nextSyncDelay({ ...reverted.state, lateProbeStreak: 1 }, late, at);
    expect(again.state.syncDelaySeconds).toBe(60);
    // A day later it may try again.
    const dayLater = { ...at, now: NOW + 24 * HOUR };
    expect(nextSyncDelay({ ...reverted.state, lateProbeStreak: 1 }, late, dayLater).change).toBe(
      'longer'
    );
  });

  it('waits no longer than the last step', () => {
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 1800, lateProbeStreak: 1 }, late, at)
    ).toEqual({ state: { ...base, syncDelaySeconds: 1800, lateProbeStreak: 2 }, change: null });
  });

  it('waits one step less after a day of probes under 1% late, stragglers included', () => {
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 300, lateProbeStreak: -22 }, stragglers, at).state
    ).toEqual({ ...base, syncDelaySeconds: 300, lateProbeStreak: -23 });
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 300, lateProbeStreak: -23 }, stragglers, at)
    ).toEqual({
      state: { ...base, syncDelaySeconds: 60, syncDelaySince: at.checkpoint },
      change: 'shorter',
    });
  });

  it('never waits less than the first step', () => {
    expect(nextSyncDelay({ ...base, lateProbeStreak: -23 }, clean, at)).toEqual({
      state: { ...base, lateProbeStreak: -24 },
      change: null,
    });
  });

  it('keeps everything when no probe measured any event', () => {
    const waiting = { ...base, syncDelaySeconds: 900, lateProbeStreak: -5 };

    expect(nextSyncDelay(waiting, { probedEvents: 0, lateEvents: 0 }, at)).toEqual({
      state: waiting,
      change: null,
    });
  });

  it('takes a wait that is no step for the first one', () => {
    expect(nextSyncDelay({ ...base, syncDelaySeconds: 123 }, clean, at).state).toEqual({
      ...base,
      lateProbeStreak: -1,
    });
  });
});
