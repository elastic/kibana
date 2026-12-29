/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CRASH_FINGERPRINT_CASES } from '../../../../common/mobile/crash_fingerprint.test_helpers';
import { CRASH_DELAY_MS } from '../../../../common/mobile/crash_groups';
import { MOBILE_CRASH_GROUPS_READ_PATTERN } from '../../../../common/sessions';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getCrashGroup } from './get_crash_group';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');
const CRASH_TIME = '2021-01-18T12:30:00.000Z';
const FINGERPRINT = 'a'.repeat(64);

const LATEST_SUMMARY = { session_id: 'df831c22-a367', last_seen: CRASH_TIME };

const LATEST = {
  crash_time: CRASH_TIME,
  reported_at: '2021-01-18T12:45:00.000Z',
  exception_type: 'SIGTRAP',
  message: 'TRAP_BRKPT at 4385823488',
  stacktrace: CRASH_FINGERPRINT_CASES.iosLaunchA.stacktrace,
  release: '8.5.0',
  os_version: '18.1',
  device_model: 'iPhone 12',
  session_id: 'DF831C22-A367',
};

const isSummaryQuery = (query: string) => query.includes(MOBILE_CRASH_GROUPS_READ_PATTERN);
const isLatestSummary = (query: string) =>
  isSummaryQuery(query) && query.includes('last_time DESC');
const isBreakdown = (query: string) => isSummaryQuery(query) && query.includes('BY value =');
const isEvents = (query: string) => query.includes('FORK') && !isSummaryQuery(query);
const isLatestCrash = (query: string) =>
  !isSummaryQuery(query) && !isEvents(query) && query.includes('LIMIT 1');

const EVENTS = [
  {
    '@timestamp': '2021-01-18T12:29:59.000Z',
    event_kind: 'log',
    name: 'ERROR',
    detail: 'Transfer failed',
    page: 'Transfer',
  },
  {
    '@timestamp': '2021-01-18T12:29:58.000Z',
    event_kind: 'request',
    name: 'POST',
    detail: 'https://api/transfers',
    status_code: 503,
    duration_ms: 420,
    page: 'Transfer',
    trace_id: 't1',
    span_id: 's1',
  },
  {
    '@timestamp': '2021-01-18T12:29:57.000Z',
    event_kind: 'tap',
    name: 'Send money',
    page: 'Transfer',
  },
];

type Row = Record<string, unknown>;

describe('getCrashGroup', () => {
  const setup = (
    {
      latestSummary = [LATEST_SUMMARY],
      latest = [LATEST],
    }: { latestSummary?: Row[]; latest?: Row[] } = {},
    breakdown: (query: string) => Row[] = () => []
  ) => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockImplementation(async ({ query }) => {
      if (isLatestSummary(query)) {
        return esqlResponse(latestSummary);
      }
      if (isBreakdown(query)) {
        return esqlResponse(breakdown(query));
      }
      if (isLatestCrash(query)) {
        return esqlResponse(latest);
      }
      return esqlResponse(isEvents(query) ? EVENTS : []);
    });
    const requests = () => client.esql.query.mock.calls.map(([request]) => request);
    return { client, esClient, requests };
  };

  const getDetail = (esClient: ReturnType<typeof setup>['esClient'], kind?: 'freezes') =>
    getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'ride-ios', filters: { os: [{ value: 'iOS', exclude: false }] } },
      fingerprint: FINGERPRINT,
      start: START,
      end: END,
      kind,
    });

  describe('with remote clusters searched', () => {
    const REMOTE = resolveIndices(['eu-west', 'us-east']);
    const rawQueries = (requests: ReturnType<typeof setup>['requests']) =>
      requests()
        .map(({ query }) => query as string)
        .filter((query) => query.includes('logs-*.otel-*'));

    it("reads the group's summaries on every cluster, and the crash and its events on the cluster of its summary alone", async () => {
      const { esClient, requests } = setup({
        latestSummary: [
          {
            ...LATEST_SUMMARY,
            _index: 'eu-west:digital-experience-sessions-crashes-mobile-2-2026.12',
          },
        ],
      });

      await getCrashGroup({
        esClient,
        indices: REMOTE,
        filters: { serviceName: 'ride-ios', filters: { os: [{ value: 'iOS', exclude: false }] } },
        fingerprint: FINGERPRINT,
        start: START,
        end: END,
      });

      const summaries = requests().filter(({ query }) =>
        (query as string).includes(MOBILE_CRASH_GROUPS_READ_PATTERN)
      );
      expect(summaries.length).toBeGreaterThan(0);
      summaries.forEach(({ query }) =>
        expect(query).toContain(
          `${MOBILE_CRASH_GROUPS_READ_PATTERN}, eu-west:${MOBILE_CRASH_GROUPS_READ_PATTERN}, us-east:${MOBILE_CRASH_GROUPS_READ_PATTERN}`
        )
      );
      const raw = rawQueries(requests);
      expect(raw.length).toBeGreaterThan(0);
      raw.forEach((query) => {
        expect(query).toContain('eu-west:logs-*.otel-*');
        expect(query).not.toContain('us-east:');
        expect(query).not.toMatch(/FROM logs-\*\.otel-\*/);
      });
    });

    it("reads a crash of this cluster's own from this cluster alone", async () => {
      const { esClient, requests } = setup({
        latestSummary: [
          { ...LATEST_SUMMARY, _index: 'digital-experience-sessions-crashes-mobile-2-2026.12' },
        ],
      });

      await getCrashGroup({
        esClient,
        indices: REMOTE,
        filters: { serviceName: 'ride-ios', filters: { os: [{ value: 'iOS', exclude: false }] } },
        fingerprint: FINGERPRINT,
        start: START,
        end: END,
      });

      rawQueries(requests).forEach((query) => expect(query).not.toContain('eu-west:'));
    });
  });

  it("returns the breakdowns from the group's summaries, the latest crash and its session's events", async () => {
    const { esClient, requests } = setup({}, (query) =>
      query.includes('BY value = release')
        ? // The top values and the crashes without a release, as the query cuts them; the total
          // also counts 8.1.0's 4 crashes, which the limit left out.
          ['8.5.0', '8.4.1', '8.4.0', '8.3.0', '8.2.0', null].map((value, index) => ({
            value,
            count: 10 - index,
            total: 49,
          }))
        : [{ value: '18.1', count: 3, total: 3 }]
    );

    const detail = await getDetail(esClient);

    expect(detail.latestCrash).toEqual({
      time: CRASH_TIME,
      reportedAt: '2021-01-18T12:45:00.000Z',
      type: 'SIGTRAP',
      message: 'TRAP_BRKPT at 4385823488',
      stacktrace: LATEST.stacktrace,
      release: '8.5.0',
      osVersion: '18.1',
      deviceModel: 'iPhone 12',
      sessionId: 'DF831C22-A367',
      durationMs: null,
      thresholdMs: null,
      fatal: null,
    });
    // The top 5, the rest and the crashes without a release as "Other".
    expect(detail.releases).toEqual({
      top: [
        { key: '8.5.0', count: 10 },
        { key: '8.4.1', count: 9 },
        { key: '8.4.0', count: 8 },
        { key: '8.3.0', count: 7 },
        { key: '8.2.0', count: 6 },
      ],
      other: 9,
    });
    expect(detail.osVersions).toEqual({ top: [{ key: '18.1', count: 3 }], other: 0 });
    expect(detail.deviceModels).toEqual({ top: [{ key: '18.1', count: 3 }], other: 0 });
    // Oldest first, the first event listed at offset 0.
    expect(detail.beforeCrash.map(({ kind, offsetMs }) => ({ kind, offsetMs }))).toEqual([
      { kind: 'tap', offsetMs: 0 },
      { kind: 'request', offsetMs: 1000 },
      { kind: 'log', offsetMs: 2000 },
    ]);
    expect(detail.beforeCrash[1]).toMatchObject({
      traceId: 't1',
      spanId: 's1',
      statusCode: 503,
      durationMs: 420,
    });

    // The breakdowns read only the crash group summaries.
    const breakdownRequests = requests().filter(({ query }) => isBreakdown(query));
    expect(breakdownRequests).toHaveLength(3);
    breakdownRequests.forEach(({ query }) => {
      expect(query).not.toContain('FROM logs');
      expect(query).toContain('INLINE STATS total = SUM(count)');
      expect(query).toContain('STATS count = SUM(count) BY value =');
    });
    expect(breakdownRequests.map(({ query }) => /BY value = (\S+)/.exec(query)?.[1])).toEqual([
      'release',
      '`os.version`',
      '`device.model_name`',
    ]);
  });

  it('reads the latest crash with the session of the latest summary in a window of the crash delay, not after the crash summarized', async () => {
    const { esClient, requests } = setup();

    await getDetail(esClient);

    const [latestRequest] = requests().filter(({ query }) => isLatestCrash(query));
    const lastMs = Date.parse(CRASH_TIME);
    const { range } = (latestRequest.filter as { bool: { filter: Array<{ range: object }> } }).bool
      .filter[0];
    const { gte, lt } = (range as Record<string, { gte: number; lt: number }>)['@timestamp'];
    expect(gte).toBe(lastMs);
    expect(lt - gte).toBeGreaterThanOrEqual(CRASH_DELAY_MS);
    expect(lt - gte).toBeLessThanOrEqual(CRASH_DELAY_MS + MINUTE);
    expect(latestRequest.query).toContain('IN ("app.crash", "crash")');
    expect(latestRequest.params).toEqual(
      expect.arrayContaining([
        { session_id: 'df831c22-a367' },
        { session_id_lower: 'df831c22-a367' },
        { session_id_upper: 'DF831C22-A367' },
        { fingerprint: FINGERPRINT },
        // Past the summary's millisecond, so a freeze's nanoseconds don't leave it out
        { crashTimeEnd: new Date(lastMs + 1).toISOString() },
      ])
    );
    expect(latestRequest.query).toContain('WHERE crash_time < TO_DATETIME(?crashTimeEnd)');
  });

  it("reads the session's events before the crash as before, from the crash's own session id", async () => {
    const { esClient, requests } = setup();

    await getDetail(esClient);

    const [eventsRequest] = requests().filter(({ query }) => isEvents(query));
    const crashMs = Date.parse(CRASH_TIME);
    expect(eventsRequest.filter).toEqual({
      bool: {
        filter: [
          {
            range: { '@timestamp': { gte: crashMs - DAY, lt: crashMs, format: 'epoch_millis' } },
          },
          expect.anything(),
        ],
      },
    });
    expect(eventsRequest.params).toEqual(
      expect.arrayContaining([{ session_id_upper: 'DF831C22-A367' }, { before: CRASH_TIME }])
    );
  });

  it('reads the session before when a crash sent later happened, not when it was sent', async () => {
    const happenedAt = '2021-01-18T12:10:00.000Z';
    const { esClient, requests } = setup({
      latest: [{ ...LATEST, crash_time: happenedAt, reported_at: CRASH_TIME }],
    });

    const detail = await getDetail(esClient);

    expect(detail.latestCrash).toMatchObject({ time: happenedAt, reportedAt: CRASH_TIME });
    const [eventsRequest] = requests().filter(({ query }) => isEvents(query));
    expect(eventsRequest.params).toEqual(expect.arrayContaining([{ before: happenedAt }]));
  });

  it('runs no raw read when no summary has the group', async () => {
    const { esClient, requests } = setup({ latestSummary: [] });

    const detail = await getDetail(esClient);

    expect(detail).toEqual({
      latestCrash: null,
      releases: { top: [], other: 0 },
      osVersions: { top: [], other: 0 },
      deviceModels: { top: [], other: 0 },
      beforeCrash: [],
    });
    // The latest summary and the three breakdowns.
    expect(requests()).toHaveLength(4);
    requests().forEach(({ query }) => expect(isSummaryQuery(query)).toBe(true));
  });

  it('has no latest crash or events when its record is no longer there', async () => {
    const { esClient, requests } = setup({ latest: [] });

    const detail = await getDetail(esClient);

    expect(detail.latestCrash).toBeNull();
    expect(detail.beforeCrash).toEqual([]);
    expect(requests().filter(({ query }) => isEvents(query))).toHaveLength(0);
  });

  it('has no events before a crash without a session', async () => {
    const { esClient, requests } = setup({ latest: [{ ...LATEST, session_id: null }] });

    const detail = await getDetail(esClient);

    expect(detail.latestCrash?.sessionId).toBeNull();
    expect(detail.beforeCrash).toEqual([]);
    expect(requests().filter(({ query }) => isEvents(query))).toHaveLength(0);
  });

  it("reads a freeze group's freezes, with the latest one's duration, threshold and fatal", async () => {
    const { esClient, requests } = setup({
      latest: [{ ...LATEST, duration_ms: 7500, threshold: 5000, fatal: true }],
    });

    const detail = await getDetail(esClient, 'freezes');

    expect(detail.latestCrash).toEqual(
      expect.objectContaining({ durationMs: 7500, thresholdMs: 5000, fatal: true })
    );
    const [{ query }] = requests().filter(({ query: text }) => isLatestCrash(text));
    expect(query).toContain('IN ("anr", "hang")');
    expect(query).not.toContain('"app.crash"');
    const summaryRequest = requests().find(({ filter }) => JSON.stringify(filter).includes('anr'));
    expect(summaryRequest?.filter).toBeDefined();
  });

  it('counts an empty value in "Other", not as a blank one', async () => {
    const { esClient } = setup({}, () => [
      { value: 'Pixel 8', count: 3, total: 5 },
      { value: '', count: 2, total: 5 },
    ]);

    const detail = await getDetail(esClient);

    expect(detail.deviceModels).toEqual({ top: [{ key: 'Pixel 8', count: 3 }], other: 2 });
  });

  it('matches the stored fingerprint, computing none, for a key no crash can compute', async () => {
    const { esClient, requests } = setup();

    await getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'ride-ios' },
      fingerprint: 'ingest-fingerprint',
      start: START,
      end: END,
    });

    const [latestRequest] = requests().filter(({ query }) => isLatestCrash(query));
    expect(latestRequest.query).toContain(
      '| WHERE `attributes.elastic.error.grouping_key` == ?fingerprint'
    );
    expect(latestRequest.query).not.toContain('SHA256');
  });

  it("filters the summaries on the crash's own release and OS, and the environment", async () => {
    const { esClient, requests } = setup();

    await getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: {
        serviceName: 'ride-ios',
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '8.5.0', exclude: false }],
        },
      },
      fingerprint: FINGERPRINT,
      start: START,
      end: END,
      environment: 'production',
    });

    const [summaryRequest] = requests().filter(({ query }) => isLatestSummary(query));
    const filters = JSON.stringify(summaryRequest.filter);
    expect(filters).toContain('{"term":{"service.name":"ride-ios"}}');
    expect(filters).toContain('{"terms":{"os.name":["iOS"]}}');
    expect(filters).toContain('{"terms":{"release":["8.5.0"]}}');
  });

  it('includes replay context when the crashed session has a replay recording', async () => {
    const { client, esClient } = setup();
    const replayStartMs = Date.parse(CRASH_TIME) - 12_000;
    client.search.mockResolvedValue({
      body: {
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        timed_out: false,
        hits: {
          hits: [
            {
              _index: 'logs-rum.replay.otel-default',
              fields: { '@timestamp': [new Date(replayStartMs).toISOString()] },
            },
          ],
        },
      },
    } as never);

    const detail = await getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      fingerprint: FINGERPRINT,
      start: START,
      end: END,
    });

    expect(detail.replay).toEqual({ offsetMs: 12_000, cluster: undefined });
  });

  it('matches iOS next-launch crashes with uppercase session IDs against replay start time', async () => {
    const { client, esClient } = setup();
    const replayStartMs = Date.parse(CRASH_TIME) - 25_000;
    client.search.mockResolvedValue({
      body: {
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        timed_out: false,
        hits: {
          hits: [
            {
              _index: 'logs-rum.replay.otel-default',
              fields: { '@timestamp': [new Date(replayStartMs).toISOString()] },
            },
          ],
        },
      },
    } as never);

    const detail = await getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'ride-ios', filters: { os: [{ value: 'iOS', exclude: false }] } },
      fingerprint: FINGERPRINT,
      start: START,
      end: END,
    });

    expect(detail.replay).toEqual({ offsetMs: 25_000, cluster: undefined });
    const searchReq = client.search.mock.calls[0]?.[0];
    const queryJson = JSON.stringify(searchReq?.query);
    expect(queryJson).toContain('"resource.attributes.service.name":"ride-ios"');
    expect(queryJson).toContain(`"lte":"${CRASH_TIME}"`);
    expect(queryJson).toContain('"attributes.session.id":["DF831C22-A367","df831c22-a367"]');
  });

  it('includes replay context for React Native mobile crashes', async () => {
    const { client, esClient } = setup();
    const replayStartMs = Date.parse(CRASH_TIME) - 18_500;
    client.search.mockResolvedValue({
      body: {
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        timed_out: false,
        hits: {
          hits: [
            {
              _index: 'logs-rum.replay.otel-default',
              fields: { '@timestamp': [new Date(replayStartMs).toISOString()] },
            },
          ],
        },
      },
    } as never);

    const detail = await getCrashGroup({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'shop-mobile' },
      fingerprint: FINGERPRINT,
      start: START,
      end: END,
    });

    expect(detail.replay).toEqual({ offsetMs: 18_500, cluster: undefined });
  });

  it('returns the originating remote cluster on latestCrash when summary comes from CCS', async () => {
    const { esClient } = setup({
      latestSummary: [
        {
          ...LATEST_SUMMARY,
          _index: 'eu-west:digital-experience-crashes-mobile-1-2021.01.18',
        },
      ],
    });

    const detail = await getDetail(esClient);

    expect(detail.latestCrash?.cluster).toBe('eu-west');
  });
});
