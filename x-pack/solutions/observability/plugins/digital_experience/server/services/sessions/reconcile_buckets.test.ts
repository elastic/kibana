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
      { startMs: b1, endMs: b1 + BUCKET_MS, actualCount: 3 },
      { startMs: b3, endMs: b3 + BUCKET_MS, actualCount: 95 },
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
        // Shared session ID across two services: one unchanged, one grew -> stale
        { service: 'app-a', session: 'shared-sid', eventCount: 10, replayStartCount: 0 },
        { service: 'app-b', session: 'shared-sid', eventCount: 12, replayStartCount: 0 },
      ],
      existingCounts: [
        { service: 'shop', session: 'unchanged', eventCount: 20, hasReplay: true },
        { service: 'shop', session: 'late-events', eventCount: 20, hasReplay: false },
        { service: 'shop', session: 'late-replay', eventCount: 15, hasReplay: false },
        { service: 'shop', session: 'straddled-24h', eventCount: 40, hasReplay: false },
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

describe('reconcileDirtyBuckets', () => {
  const signal = new AbortController().signal;
  const logger = loggingSystemMock.createLogger();

  it('seeds bucket counts on first run without rebuilding any sessions', async () => {
    const b1 = Date.parse('2026-12-02T09:00:00.000Z');
    const { esClient, esqlQuery, bulk } = createEsClient(() =>
      esqlResponse(['events', 'bucket'], [[120, new Date(b1).toISOString()]])
    );

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {},
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(res.dirtyBuckets).toBe(0);
    expect(res.rebuiltSessions).toBe(0);
    expect(res.finished).toBe(true);
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 120 });
    expect(res.state.bucketTrackedFrom).toBe(
      new Date(floorToBucket(CHECKPOINT - 2 * HOUR, BUCKET_MS)).toISOString()
    );
    expect(esqlQuery).toHaveBeenCalledTimes(1);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('skips probing when called within probeIntervalMs', async () => {
    const trackedFrom = new Date(CHECKPOINT - HOUR).toISOString();
    const { esClient, esqlQuery } = createEsClient(() => esqlResponse(['events', 'bucket'], []));

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: { [String(Date.parse('2026-12-02T09:00:00.000Z'))]: 50 },
        bucketTrackedFrom: trackedFrom,
        lastReconcileProbeAt: new Date(NOW - 2 * MINUTE).toISOString(),
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(esqlQuery).not.toHaveBeenCalled();
    expect(res.dirtyBuckets).toBe(0);
    expect(res.probedEvents).toBe(0);
    expect(res.finished).toBe(true);
  });

  it('rebuilds only missing/stale sessions inside a dirty bucket and skips unchanged ones', async () => {
    const dirtyBucketMs = Date.parse('2026-12-02T09:10:00.000Z');
    const cleanBucketMs = Date.parse('2026-12-02T09:15:00.000Z');
    const summaryQueries: string[] = [];

    const { esClient, bulk } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(
          ['events', 'bucket'],
          [
            [150, new Date(dirtyBucketMs).toISOString()], // grew from 100 -> dirty
            [80, new Date(cleanBucketMs).toISOString()], // unchanged -> skipped
          ]
        );
      }
      if (query.includes('COUNT_DISTINCT')) {
        return esqlResponse(['sessions'], [[3]]);
      }
      if (query.includes('VALUES(session_id)')) {
        return esqlResponse(
          ['session_ids', 'bucket'],
          [[['s-unchanged', 's-late', 's-new'], '000']]
        );
      }
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        return esqlResponse(
          ['service.name', 'session.id', 'event_count', 'has_replay'],
          [
            ['storefront-web', 's-unchanged', 20, false],
            ['storefront-web', 's-late', 10, false],
          ]
        );
      }
      if (!query.includes('FORK') && query.includes('replay_start_count = COUNT(*)')) {
        return esqlResponse(
          ['event_count', 'replay_start_count', 'service', 'session'],
          [
            [20, 0, 'storefront-web', 's-unchanged'], // unchanged
            [15, 0, 'storefront-web', 's-late'], // grew
            [35, 0, 'storefront-web', 's-new'], // missing
          ]
        );
      }
      // Full FORK summary query
      summaryQueries.push(query);
      return esqlResponse(
        ['service', 'session', 'start_time', 'end_time', 'event_count', 'page_view_count'],
        [
          [
            'storefront-web',
            's-late',
            '2026-12-02T09:10:00.000Z',
            '2026-12-02T09:30:00.000Z',
            15,
            4,
          ],
          [
            'storefront-web',
            's-new',
            '2026-12-02T09:10:05.000Z',
            '2026-12-02T09:35:00.000Z',
            35,
            25,
          ],
        ]
      );
    });

    const state: BucketReconcileState = {
      bucketCounts: {
        [String(dirtyBucketMs)]: 100,
        [String(cleanBucketMs)]: 80,
      },
      bucketTrackedFrom: new Date(dirtyBucketMs).toISOString(),
      lastReconcileProbeAt: new Date(NOW - 10 * MINUTE).toISOString(),
    };

    const res = await reconcileDirtyBuckets({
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
    });

    expect(res.dirtyBuckets).toBe(1);
    // The probe counted 150 + 80 events, of which the 50 the first bucket grew by came late.
    expect(res).toEqual(expect.objectContaining({ probedEvents: 230, lateEvents: 50 }));
    expect(res.rebuiltSessions).toBe(2);
    expect(res.finished).toBe(true);
    expect(res.state.bucketCounts?.[String(dirtyBucketMs)]).toBe(150);
    expect(res.state.lastReconcileProbeAt).toBe(new Date(NOW).toISOString());

    // The heavy FORK query must exclude the unchanged session and rebuild up to CHECKPOINT.
    expect(summaryQueries).toHaveLength(1);
    expect(summaryQueries[0]).toContain('s-late');
    expect(summaryQueries[0]).toContain('s-new');
    expect(summaryQueries[0]).not.toContain('s-unchanged');
    expect(bulk).toHaveBeenCalledTimes(1);
  });

  it('writes nothing and advances baseline when a dirty bucket has 0 stale sessions (count-vs-fetch race)', async () => {
    const dirtyBucketMs = Date.parse('2026-12-02T09:10:00.000Z');
    const { esClient, bulk } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(['events', 'bucket'], [[101, new Date(dirtyBucketMs).toISOString()]]);
      }
      if (query.includes('COUNT_DISTINCT')) {
        return esqlResponse(['sessions'], [[1]]);
      }
      if (query.includes('VALUES(session_id)')) {
        return esqlResponse(['session_ids', 'bucket'], [[['s1'], '000']]);
      }
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        return esqlResponse(
          ['service.name', 'session.id', 'event_count', 'has_replay'],
          [['storefront-web', 's1', 21, false]]
        );
      }
      return esqlResponse(
        ['event_count', 'replay_start_count', 'service', 'session'],
        [[21, 0, 'storefront-web', 's1']]
      );
    });

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: { [String(dirtyBucketMs)]: 100 },
        bucketTrackedFrom: new Date(dirtyBucketMs).toISOString(),
        lastReconcileProbeAt: null,
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(res.dirtyBuckets).toBe(1);
    expect(res.rebuiltSessions).toBe(0);
    expect(res.finished).toBe(true);
    expect(res.state.bucketCounts?.[String(dirtyBucketMs)]).toBe(101);
    expect(bulk).not.toHaveBeenCalled();
  });

  it('splits diff batches in half when ES|QL hits maxRows to avoid silent truncation', async () => {
    const rawCalls: string[] = [];
    const { esClient } = createEsClient((query) => {
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        // First combined batch of 2 IDs hits maxRows=2; halved batches of 1 return 1 row each.
        if (query.includes('"s1"') && query.includes('"s2"')) {
          return esqlResponse(
            ['service.name', 'session.id', 'event_count', 'has_replay'],
            [
              ['app-a', 's1', 10, false],
              ['app-b', 's2', 10, false],
            ]
          );
        }
        return esqlResponse(
          ['service.name', 'session.id', 'event_count', 'has_replay'],
          query.includes('"s1"') ? [['app-a', 's1', 10, false]] : [['app-b', 's2', 10, false]]
        );
      }
      rawCalls.push(query);
      if (query.includes('"s1"') && query.includes('"s2"')) {
        // Simulate 10 rows (hitting maxRows=10) when s1+s2 span multiple services.
        return esqlResponse(
          ['event_count', 'replay_start_count', 'service', 'session'],
          Array.from({ length: 10 }, (_, idx) => [10, 0, `svc-${idx}`, idx < 5 ? 's1' : 's2'])
        );
      }
      return esqlResponse(
        ['event_count', 'replay_start_count', 'service', 'session'],
        query.includes('"s1"') ? [[10, 0, 'app-a', 's1']] : [[15, 0, 'app-b', 's2']]
      );
    });

    const diff = await filterStaleSessionIds({
      platform: BROWSER_SESSIONS_PLATFORM,
      esClient,
      window: {
        rebuildFrom: '2026-12-01T10:00:00.000Z',
        changedTo: '2026-12-02T09:59:00.000Z',
      },
      ids: ['s1', 's2'],
      signal,
      concurrency: 1,
      maxRows: 10,
      stopAt: Date.now() + 60_000,
    });

    expect(diff).toEqual({ staleIds: ['s2'], finished: true });
    // Initial batch of 2 (sessionsPerQuery(10) = 2) hit maxRows=10, then split into 2 batches of 1 -> 3 total raw queries.
    expect(rawCalls).toHaveLength(3);
  });

  it('leaves unfinished buckets dirty and probe timestamp unset when budget runs out', async () => {
    const b1 = Date.parse('2026-12-02T09:10:00.000Z');
    const b2 = Date.parse('2026-12-02T09:15:00.000Z');
    const { esClient } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(
          ['events', 'bucket'],
          [
            [50, new Date(b1).toISOString()],
            [60, new Date(b2).toISOString()],
          ]
        );
      }
      return esqlResponse(['sessions'], [[0]]);
    });

    const prevProbe = new Date(NOW - 10 * MINUTE).toISOString();
    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: { [String(b1)]: 10, [String(b2)]: 10 },
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: prevProbe,
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 0, // immediate cutoff
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(res.finished).toBe(false);
    expect(res.dirtyBuckets).toBe(2);
    // Neither bucket updated and lastReconcileProbeAt stayed old so the next run resumes immediately.
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 10, [String(b2)]: 10 });
    expect(res.state.lastReconcileProbeAt).toBe(prevProbe);
  });

  it('merges same-tick recentlyWritten summaries into diff so pre-refresh writes are not duplicated while newer late events still trigger', async () => {
    const { esClient } = createEsClient((query) => {
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        // Stale pre-refresh counts in ES (both still look like 10)
        return esqlResponse(
          ['service.name', 'session.id', 'event_count', 'has_replay'],
          [
            ['storefront-web', 's-healed', 10, false],
            ['storefront-web', 's-even-later', 10, false],
          ]
        );
      }
      return esqlResponse(
        ['event_count', 'replay_start_count', 'service', 'session'],
        [
          [12, 0, 'storefront-web', 's-healed'], // matches recentlyWritten (12) -> skip!
          [13, 0, 'storefront-web', 's-even-later'], // grew past recentlyWritten (12 -> 13) -> rebuild!
        ]
      );
    });

    const diff = await filterStaleSessionIds({
      platform: BROWSER_SESSIONS_PLATFORM,
      esClient,
      window: {
        rebuildFrom: '2026-12-01T10:00:00.000Z',
        changedTo: '2026-12-02T09:59:00.000Z',
      },
      ids: ['s-healed', 's-even-later'],
      signal,
      concurrency: 1,
      maxRows: 1000,
      stopAt: Date.now() + 60_000,
      recentlyWritten: [
        { service: 'storefront-web', session: 's-healed', eventCount: 12, hasReplay: false },
        { service: 'storefront-web', session: 's-even-later', eventCount: 12, hasReplay: false },
      ],
    });

    expect(diff).toEqual({ staleIds: ['s-even-later'], finished: true });
  });

  it('deduplicates multi-bucket sessions across dirty buckets so each session is rebuilt once per run', async () => {
    const b1 = Date.parse('2026-12-02T09:10:00.000Z');
    const b2 = Date.parse('2026-12-02T09:15:00.000Z');
    const summaryQueries: string[] = [];
    const { esClient, bulk } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(
          ['events', 'bucket'],
          [
            [20, new Date(b1).toISOString()],
            [20, new Date(b2).toISOString()],
          ]
        );
      }
      if (query.includes('COUNT_DISTINCT')) {
        return esqlResponse(['sessions'], [[1]]);
      }
      if (query.includes('VALUES(session_id)')) {
        return esqlResponse(['session_ids', 'bucket'], [[['s-long'], '000']]);
      }
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        return esqlResponse(['service.name', 'session.id', 'event_count', 'has_replay'], []);
      }
      if (!query.includes('FORK') && query.includes('replay_start_count = COUNT(*)')) {
        return esqlResponse(
          ['event_count', 'replay_start_count', 'service', 'session'],
          [[40, 0, 'storefront-web', 's-long']]
        );
      }
      summaryQueries.push(query);
      return esqlResponse(
        ['service', 'session', 'start_time', 'end_time', 'event_count', 'page_view_count'],
        [
          [
            'storefront-web',
            's-long',
            '2026-12-02T09:10:00.000Z',
            '2026-12-02T09:19:00.000Z',
            40,
            10,
          ],
        ]
      );
    });

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: {},
        bucketTrackedFrom: new Date(b1).toISOString(),
        lastReconcileProbeAt: new Date(NOW - 10 * MINUTE).toISOString(),
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(res.dirtyBuckets).toBe(2);
    expect(res.rebuiltSessions).toBe(1);
    expect(summaryQueries).toHaveLength(1);
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(res.state.bucketCounts).toEqual({ [String(b1)]: 20, [String(b2)]: 20 });
  });

  it('measures the late share over the buckets from measureFromMs only', async () => {
    const before = Date.parse('2026-12-02T09:10:00.000Z');
    const after = Date.parse('2026-12-02T09:15:00.000Z');
    const { esClient } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(
          ['events', 'bucket'],
          [
            [150, new Date(before).toISOString()],
            [90, new Date(after).toISOString()],
          ]
        );
      }
      if (query.includes('COUNT_DISTINCT')) {
        return esqlResponse(['sessions'], [[0]]);
      }
      return esqlResponse(['service', 'session'], []);
    });

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: { [String(before)]: 100, [String(after)]: 80 },
        bucketTrackedFrom: new Date(before).toISOString(),
        lastReconcileProbeAt: new Date(NOW - 10 * MINUTE).toISOString(),
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      measureFromMs: after,
      signal,
    });

    // Both buckets are dirty, but only the one counted since the wait changed is measured.
    expect(res).toEqual(
      expect.objectContaining({ dirtyBuckets: 2, probedEvents: 90, lateEvents: 10 })
    );
  });

  it('diffs a busy bucket one id range at a time instead of holding all of its ids', async () => {
    const bucketMs = Date.parse('2026-12-02T09:10:00.000Z');
    const calls: string[] = [];
    let idRanges = 0;

    const { esClient } = createEsClient((query) => {
      if (query.includes('BUCKET(@timestamp')) {
        return esqlResponse(['events', 'bucket'], [[150, new Date(bucketMs).toISOString()]]);
      }
      if (query.includes('COUNT_DISTINCT')) {
        // More sessions than one id query returns, so the bucket's ids come in two ranges.
        return esqlResponse(['sessions'], [[IDS_PER_QUERY + 1]]);
      }
      if (query.includes('VALUES(session_id)')) {
        idRanges += 1;
        calls.push(`ids ${idRanges}`);
        return esqlResponse(['session_ids', 'bucket'], [[[`s-${idRanges}`], '000']]);
      }
      if (query.includes(`FROM ${BROWSER_SESSIONS_PLATFORM.indexBase}-*`)) {
        calls.push('existing');
        return esqlResponse(['service.name', 'session.id', 'event_count', 'has_replay'], []);
      }
      if (!query.includes('FORK') && query.includes('replay_start_count = COUNT(*)')) {
        return esqlResponse(['event_count', 'replay_start_count', 'service', 'session'], []);
      }
      return esqlResponse(['service', 'session'], []);
    });

    const res = await reconcileDirtyBuckets({
      platform: BROWSER_SESSIONS_PLATFORM,
      config: CONFIG,
      state: {
        bucketCounts: { [String(bucketMs)]: 100 },
        bucketTrackedFrom: new Date(bucketMs).toISOString(),
        lastReconcileProbeAt: new Date(NOW - 10 * MINUTE).toISOString(),
      },
      esClient,
      checkpointMs: CHECKPOINT,
      now: NOW,
      budgetMs: 45_000,
      timeLimitMs: 240_000,
      concurrency: 2,
      logger,
      signal,
    });

    expect(res.finished).toBe(true);
    // Each range is diffed before the next one is queried.
    expect(calls).toEqual(['ids 1', 'existing', 'ids 2', 'existing']);
    expect(res.state.bucketCounts).toEqual({ [String(bucketMs)]: 150 });
  });
});

describe('nextSyncDelay', () => {
  const at = { now: NOW, checkpoint: new Date(CHECKPOINT).toISOString() };
  const base: SyncDelayState = {
    syncDelaySeconds: 60,
    lateProbeStreak: 0,
    syncDelaySince: null,
    lateShareBeforeStep: null,
    syncDelayCeilingSeconds: null,
    syncDelayCeilingUntil: null,
  };
  // 4% of events late, 1% late, and none.
  const late = { probedEvents: 10_000, lateEvents: 400 };
  const halved = { probedEvents: 10_000, lateEvents: 200 };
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

  it('leaves a share below 1% to the probe, however many buckets it touches', () => {
    expect(
      nextSyncDelay(
        { ...base, lateProbeStreak: 1 },
        { probedEvents: 1_000_000, lateEvents: 500 },
        at
      )
    ).toEqual({ state: base, change: null });
  });

  it('keeps a raised wait once the late share has at least halved', () => {
    const raised = { ...base, syncDelaySeconds: 300, lateShareBeforeStep: 0.04 };

    expect(nextSyncDelay(raised, halved, at)).toEqual({
      state: { ...raised, lateShareBeforeStep: null, lateProbeStreak: 1 },
      change: null,
    });
  });

  it('goes back when waiting longer did not make fewer events late, and stays below that for a day', () => {
    const raised = { ...base, syncDelaySeconds: 300, lateShareBeforeStep: 0.04 };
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
    const dayLater = { now: NOW + 24 * HOUR, checkpoint: at.checkpoint };
    expect(nextSyncDelay({ ...reverted.state, lateProbeStreak: 1 }, late, dayLater).change).toBe(
      'longer'
    );
  });

  it('waits no longer than the last step', () => {
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 1800, lateProbeStreak: 1 }, late, at)
    ).toEqual({ state: { ...base, syncDelaySeconds: 1800, lateProbeStreak: 2 }, change: null });
  });

  it('waits one step less after a day of probes without a late event, and never below the first', () => {
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 300, lateProbeStreak: -22 }, clean, at).state
    ).toEqual({ ...base, syncDelaySeconds: 300, lateProbeStreak: -23 });
    expect(
      nextSyncDelay({ ...base, syncDelaySeconds: 300, lateProbeStreak: -23 }, clean, at)
    ).toEqual({
      state: { ...base, syncDelaySeconds: 60, syncDelaySince: at.checkpoint },
      change: 'shorter',
    });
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
