/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CRASH_DELAY_MS } from '../../../../common/mobile/crash_groups';
import { MOBILE_FIELDS } from '../../../../common/mobile/fields';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
} from '../../../../common/sessions';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getCrashFilterOptions, getCrashGroups, getCrashReleases } from './get_crash_groups';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-12-08T12:00:00.000Z');
const END = Date.parse('2026-12-08T13:00:00.000Z');
/** Summaries older than any lookback the tests ask for. */
const SUMMARIES_FROM = END - 120 * DAY;

const groupRow = (fingerprint: string, overrides: Record<string, unknown> = {}) => ({
  fingerprint,
  users: 3,
  events: 3,
  sessions: 3,
  first_seen: '2026-12-08T12:05:00.000Z',
  last_seen: '2026-12-08T12:55:00.000Z',
  exception_type: 'java.lang.NullPointerException',
  session_id: 'session-1',
  first_release: '4.2.0',
  last_release: '4.2.0',
  ...overrides,
});

const historyRow = (fingerprint: string, overrides: Record<string, unknown> = {}) => ({
  fingerprint,
  releases: '4.2.0',
  first_seen: '2026-12-08T12:05:00.000Z',
  first_release: '4.2.0',
  ...overrides,
});

/** A client whose queries no test answers, as the labels' last one, have no rows. */
const createClient = () => {
  const mock = createTracedEsClientMock();
  mock.client.esql.query.mockResolvedValue(esqlResponse([]));
  return mock;
};

const filtersOf = (request: { filter?: unknown }): unknown[] =>
  (request.filter as { bool: { filter: unknown[] } }).bool.filter;

const fromOf = ({ query }: { query: string }): string | undefined =>
  query.match(/(?:^|;\s*)FROM (\S+)/)?.[1];

/** The groups, their history and their labels, without the newest release's sessions. */
const WITHOUT_LATEST_RELEASE = [
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  expect.stringContaining('logs'),
];

describe('getCrashGroups', () => {
  it('has no groups, and runs no other query, without crash group summaries', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockResolvedValue(esqlResponse([]));

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups).toEqual([]);
    expect(client.esql.query).toHaveBeenCalledTimes(1);
  });

  it('reads the summaries, and the logs only for the messages of the groups listed', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(client.esql.query.mock.calls.map(([request]) => fromOf(request))).toEqual([
      MOBILE_CRASH_GROUPS_READ_PATTERN,
      MOBILE_CRASH_GROUPS_READ_PATTERN,
      MOBILE_SESSIONS_READ_PATTERN,
      expect.stringContaining('logs'),
    ]);
  });

  it("reads each group's message and frame from its latest crash, in the session the summaries name", async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('npe', { session_id: 'abc-1', last_seen: '2026-12-08T12:30:00.000Z' }),
          groupRow('oom', { session_id: 'def-2', last_seen: '2026-12-08T12:55:00.000Z' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([historyRow('npe'), historyRow('oom')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]))
      .mockResolvedValueOnce(
        esqlResponse([{ fingerprint: 'npe', message: 'TrackRecorder is null' }])
      );

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups.map(({ fingerprint, message }) => [fingerprint, message])).toEqual([
      ['npe', 'TrackRecorder is null'],
      ['oom', null],
    ]);
    const [, , , [labelsRequest]] = client.esql.query.mock.calls;
    // Only the listed groups' latest sessions, in either case EDOT iOS may send the id in
    expect(labelsRequest.query).toContain('IN ("abc-1", "ABC-1", "def-2", "DEF-2")');
    // Each group's crashes in its own latest session, up to its latest one
    expect(labelsRequest.query).toContain('fingerprint == "npe"');
    expect(labelsRequest.query).toContain('IN ("abc-1", "ABC-1")');
    expect(labelsRequest.query).toContain('crash_time < TO_DATETIME("2026-12-08T12:30:00.001Z")');
    expect(labelsRequest.query).toContain('fingerprint == "oom"');
    expect(labelsRequest.query).toContain('IN ("def-2", "DEF-2")');
    expect(labelsRequest.query).toContain('crash_time < TO_DATETIME("2026-12-08T12:55:00.001Z")');
    expect(labelsRequest.query).toContain('message = LAST(');
    // From the first latest crash to the last one's send delay
    const [range] = filtersOf(labelsRequest) as Array<{
      range: { '@timestamp': { gte: number; lt: number } };
    }>;
    expect(range.range['@timestamp']).toMatchObject({
      gte: Date.parse('2026-12-08T12:30:00.000Z'),
      lt: Date.parse('2026-12-08T12:55:00.000Z') + CRASH_DELAY_MS + 1,
    });
  });

  it("reads the freezes' labels only up to their latest one, of the groups that name a session", async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('anr', { session_id: 'abc-1', last_seen: '2026-12-08T12:30:00.000Z' }),
          groupRow('hang', { session_id: null, last_seen: '2026-12-08T11:00:00.000Z' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([historyRow('anr'), historyRow('hang')]));

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
      kind: 'freezes',
    });

    const [labelsRequest] = client.esql.query.mock.calls.flatMap(([request]) =>
      request.query.includes('message = LAST(') ? [request] : []
    );
    // Freezes are sent as they happen, and a group without a session has no crash to label
    const [range] = filtersOf(labelsRequest) as Array<{
      range: { '@timestamp': { gte: number; lt: number } };
    }>;
    expect(range.range['@timestamp']).toMatchObject({
      gte: Date.parse('2026-12-08T12:30:00.000Z'),
      lt: Date.parse('2026-12-08T12:30:00.000Z') + 1,
    });
  });

  it('groups the summaries by fingerprint, counting users, sessions and events', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockResolvedValue(esqlResponse([]));

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    const [[{ query, params }]] = client.esql.query.mock.calls;
    // Each summary counts its crashes in the range only, not those a range ending between them leaves out
    expect(query).toContain('MV_EXPAND times');
    expect(query).toContain(
      'WHERE times >= TO_DATETIME(?crashes_from) AND times < TO_DATETIME(?crashes_to)'
    );
    // A summary wholly in the range keeps its count; only those the range cuts through are expanded
    expect(query).toContain(
      'EVAL whole = (first_time >= TO_DATETIME(?crashes_from) AND last_time < TO_DATETIME(?crashes_to))'
    );
    expect(query).toContain('EVAL times = CASE(whole, MV_MIN(times), times)');
    expect(query).toContain('count = CASE(is_whole, TO_LONG(stored_count), expanded)');
    expect(query).toContain('last_time = CASE(is_whole, stored_last, range_last)');
    expect(params).toEqual(
      expect.arrayContaining([
        { crashes_from: new Date(START).toISOString() },
        { crashes_to: new Date(END).toISOString() },
      ])
    );
    expect(query).toContain('users = COUNT_DISTINCT(app.installation_id)');
    expect(query).toContain('sessions = COUNT(*)');
    expect(query).toContain('events = SUM(count)');
    expect(query).toContain('exception_type = LAST(type, last_time)');
    // The summaries keep no message or frames: the labels query reads them from the logs
    expect(query).toContain('session_id = LAST(`session.id`, last_time)');
    expect(query).not.toContain('message');
    expect(query).toContain('first_seen = MIN(first_time), last_seen = MAX(last_time)');
    expect(query).toContain('first_release = FIRST(release, first_time)');
    expect(query).toContain('last_release = LAST(release, last_time)');
    expect(query).toContain('ios_reports = COUNT(*) WHERE ios_report');
    expect(query).toContain('BY fingerprint | SORT users DESC, events DESC | LIMIT 100');
  });

  it('marks new the groups only the newest release crashed on, in their order', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('npe'),
          groupRow('oom', {
            users: 2,
            events: 10,
            exception_type: 'java.lang.OutOfMemoryError',
            first_release: '4.1.0',
          }),
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          historyRow('npe'),
          historyRow('oom', {
            releases: ['4.1.0', '4.2.0'],
            first_seen: '2026-11-20T09:00:00.000Z',
            first_release: '4.1.0',
          }),
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([{ 'service.name': 'trailmap-android', latest_release: '4.2.0' }])
      )
      .mockResolvedValueOnce(
        esqlResponse([{ fingerprint: 'npe', message: 'TrackRecorder is null' }])
      );

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android', release: '4.2.0' },
      start: START,
      end: END,
      environment: 'production',
    });

    expect(groups).toEqual([
      {
        fingerprint: 'npe',
        type: 'java.lang.NullPointerException',
        message: 'TrackRecorder is null',
        topFrame: null,
        users: 3,
        events: 3,
        sessions: 3,
        firstSeen: { time: '2026-12-08T12:05:00.000Z', release: '4.2.0' },
        lastSeen: { time: '2026-12-08T12:55:00.000Z', release: '4.2.0' },
        newInRelease: '4.2.0',
      },
      expect.objectContaining({
        fingerprint: 'oom',
        users: 2,
        events: 10,
        // Its first crash in the lookback, before the range.
        firstSeen: { time: '2026-11-20T09:00:00.000Z', release: '4.1.0' },
        newInRelease: null,
      }),
    ]);
  });

  it("filters the groups by the crash's own release and OS, and the history by neither release", async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android', osName: 'Android', release: '4.2.0' },
      start: START,
      end: END,
    });

    const [[groupsRequest], [historyRequest], [latestRequest]] = client.esql.query.mock.calls;
    expect(filtersOf(groupsRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'trailmap-android' } },
        { terms: { kind: ['crash'] } },
        { term: { 'os.name': 'Android' } },
        { term: { release: '4.2.0' } },
        { range: { times: { gte: START, lt: END, format: 'epoch_millis' } } },
      ])
    );
    // The first crash and the new check look 30 days back on every release, whatever the filter.
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("npe")');
    expect(filtersOf(historyRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'os.name': 'Android' } },
        { range: { times: { gte: END - 30 * DAY, lt: END, format: 'epoch_millis' } } },
      ])
    );
    expect(filtersOf(historyRequest)).not.toContainEqual({ term: { release: '4.2.0' } });
    // The newest release is the sessions' that started in the lookback, on any release.
    expect(filtersOf(latestRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'trailmap-android' } },
        { term: { 'os.name': 'Android' } },
        { range: { start_time: { gte: END - 30 * DAY, lt: END, format: 'epoch_millis' } } },
      ])
    );
    expect(filtersOf(latestRequest)).not.toContainEqual({ term: { 'app.version': '4.2.0' } });
  });

  it.each([
    ['start after the lookback does', END - 10 * DAY],
    ['start is unknown', null],
  ])(
    'marks nothing new, nor reads the newest release, when the summaries %s',
    async (_, summariesFrom) => {
      const { client, esClient } = createClient();
      client.esql.query
        .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
        .mockResolvedValueOnce(esqlResponse([historyRow('npe')]));

      const [group] = await getCrashGroups({
        summariesFrom,
        esClient,
        filters: { serviceName: 'trailmap-android' },
        start: START,
        end: END,
      });

      // The group's crashes on an older release could be in weeks the summaries no longer hold
      expect(group.newInRelease).toBeNull();
      expect(client.esql.query.mock.calls.map(([request]) => fromOf(request))).toEqual(
        WITHOUT_LATEST_RELEASE
      );
    }
  );

  it.each([
    ['ends yesterday', END - DAY, START - DAY, SUMMARIES_FROM + 75 * DAY, '4.2.0'],
    ['ends 3 days ago', END - 3 * DAY, START - 3 * DAY, SUMMARIES_FROM + 75 * DAY, '4.2.0'],
    ['is 60 days long, summaries cover its lookback', END, END - 60 * DAY, END - 65 * DAY, '4.2.0'],
    ['is 60 days long, summaries start inside its lookback', END, END - 60 * DAY, END - 40 * DAY, null],
  ])('for a range that %s', async (_, end, start, summariesFrom, expected) => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const [group] = await getCrashGroups({
      summariesFrom,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start,
      end,
    });

    expect(group.newInRelease).toBe(expected);
    if (expected === null) {
      expect(client.esql.query.mock.calls.map(([request]) => fromOf(request))).toEqual(
        WITHOUT_LATEST_RELEASE
      );
    }
  });

  it('marks nothing new without a newest release', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe', { first_release: null })]))
      .mockResolvedValueOnce(
        esqlResponse([historyRow('npe', { releases: null, first_release: null })])
      )
      .mockResolvedValueOnce(esqlResponse([]));

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(group.firstSeen.release).toBeNull();
  });

  it('looks for older releases over the whole range when it is longer than the lookback', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));
    const start = END - 90 * DAY;

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start,
      end: END,
    });

    const [, [historyRequest]] = client.esql.query.mock.calls;
    expect(filtersOf(historyRequest)).toContainEqual({
      range: { times: { gte: start, lt: END, format: 'epoch_millis' } },
    });
  });

  it('never marks new a group of EDOT iOS reports, whose fingerprint changes with every build', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('sigsegv', { exception_type: 'SIGSEGV', ios_reports: 2 }),
          groupRow('npe'),
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          historyRow('sigsegv', { first_seen: '2026-12-01T08:00:00.000Z' }),
          historyRow('npe'),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'transit-companion' },
      start: START,
      end: END,
    });

    // Both only on the newest release, but the iOS one's fingerprint can't tell an older build's.
    // Its first crash still comes from the lookback.
    expect(
      groups.map(({ fingerprint, firstSeen, newInRelease }) => ({
        fingerprint,
        firstSeen: firstSeen.time,
        newInRelease,
      }))
    ).toEqual([
      { fingerprint: 'sigsegv', firstSeen: '2026-12-01T08:00:00.000Z', newInRelease: null },
      { fingerprint: 'npe', firstSeen: '2026-12-08T12:05:00.000Z', newInRelease: '4.2.0' },
    ]);
    const [, [historyRequest]] = client.esql.query.mock.calls;
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("sigsegv", "npe")');
    expect(historyRequest.query).toContain('ios_reports = COUNT(*) WHERE ios_report');
  });

  it("keeps the range's first crash of a group the lookback misses", async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([]))
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.firstSeen).toEqual({ time: '2026-12-08T12:05:00.000Z', release: '4.2.0' });
    expect(group.newInRelease).toBeNull();
  });

  it('never marks new a group with crashes without a release, which could be older', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe')]))
      .mockResolvedValueOnce(esqlResponse([historyRow('npe', { unversioned: 2 })]));

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    // No group can be new, so the newest release isn't looked for.
    expect(client.esql.query.mock.calls.map(([request]) => fromOf(request))).toEqual(
      WITHOUT_LATEST_RELEASE
    );
  });

  it('never marks new a group whose EDOT iOS reports are only in the lookback', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('sigkill', { exception_type: 'SIGKILL' })]))
      .mockResolvedValueOnce(esqlResponse([historyRow('sigkill', { ios_reports: 1 })]));

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'transit-companion' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(client.esql.query.mock.calls.map(([request]) => fromOf(request))).toEqual(
      WITHOUT_LATEST_RELEASE
    );
  });

  it('looks for the newest release only once a group crashed on one release alone', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(esqlResponse([groupRow('npe'), groupRow('oom')]))
      .mockResolvedValueOnce(
        esqlResponse([
          historyRow('npe', { releases: ['4.1.0', '4.2.0'] }),
          historyRow('oom', { releases: '4.2.0' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([{ latest_release: '4.2.0' }]));

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups.map(({ newInRelease }) => newInRelease)).toEqual([null, '4.2.0']);
    const [, , [latestRequest]] = client.esql.query.mock.calls;
    expect(latestRequest.query).toContain('latest_release');
  });

  it('groups the freezes by their kinds, with the top frame of each, none for a freeze without frames', async () => {
    const { client, esClient } = createClient();
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          groupRow('hang', { exception_type: 'AppHang' }),
          groupRow('bare', { exception_type: 'AppHang' }),
        ])
      )
      .mockResolvedValueOnce(esqlResponse([]))
      .mockResolvedValueOnce(
        esqlResponse([
          { fingerprint: 'hang', top_frame: 'RideIos PricingCache.recompute()' },
          { fingerprint: 'bare', top_frame: '' },
        ])
      )
      .mockResolvedValueOnce(esqlResponse([groupRow('crash')]))
      .mockResolvedValueOnce(esqlResponse([]))
      .mockResolvedValueOnce(
        esqlResponse([{ fingerprint: 'crash', top_frame: 'com.example.Feed.load(Feed.java)' }])
      );

    const freezeGroups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'ride-ios' },
      start: START,
      end: END,
      kind: 'freezes',
    });
    const [crashGroup] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      filters: { serviceName: 'ride-ios' },
      start: START,
      end: END,
    });

    expect(freezeGroups.map(({ topFrame }) => topFrame)).toEqual([
      'RideIos PricingCache.recompute()',
      null,
    ]);
    // A crash group is subtitled with its message
    expect(crashGroup.topFrame).toBeNull();
    const [[freezesRequest], , , [crashesRequest]] = client.esql.query.mock.calls;
    expect(filtersOf(freezesRequest)).toContainEqual({ terms: { kind: ['anr', 'hang'] } });
    expect(filtersOf(crashesRequest)).toContainEqual({ terms: { kind: ['crash'] } });
  });
});

describe('getCrashReleases', () => {
  it('counts the crashes per release that crashed, whatever the release filter', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { release: '8.5.0', events: 2 },
        { release: '8.4.0', events: 1 },
        { release: null, events: 4 },
      ])
    );

    const releases = await getCrashReleases({
      esClient,
      filters: { serviceName: 'ride-ios', osName: 'iOS', release: '8.4.0' },
      start: START,
      end: END,
    });

    expect(releases).toEqual([
      { key: '8.5.0', count: 2 },
      { key: '8.4.0', count: 1 },
    ]);
    const [[request]] = client.esql.query.mock.calls;
    expect(fromOf(request)).toBe(MOBILE_CRASH_GROUPS_READ_PATTERN);
    expect(request.query).toContain('STATS events = SUM(count) BY release = release');
    expect(request.query).toContain('SORT events DESC, release DESC');
    expect(filtersOf(request)).toContainEqual({ term: { 'os.name': 'iOS' } });
    expect(filtersOf(request)).not.toContainEqual({ term: { release: '8.4.0' } });
  });
});

describe('getCrashFilterOptions', () => {
  it('lists the OS names and environments that crashed, whatever their own filters', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockImplementation(async ({ query }) =>
      esqlResponse(
        query.includes('BY os_name')
          ? [
              { os_name: 'iOS', events: 3 },
              { os_name: null, events: 1 },
            ]
          : [
              {
                docs: 3,
                [MOBILE_FIELDS.environment]: 'production',
                [MOBILE_FIELDS.environmentName]: null,
              },
            ]
      )
    );

    const options = await getCrashFilterOptions({
      esClient,
      filters: { serviceName: 'ride-ios', osName: 'iPadOS', release: '8.4.0' },
      start: START,
      end: END,
      environment: 'staging',
    });

    expect(options).toEqual({ osNames: [{ key: 'iOS', count: 3 }], environments: ['production'] });
    const [[osRequest], [environmentsRequest]] = client.esql.query.mock.calls;
    expect(osRequest.query).toContain('STATS events = SUM(count) BY os_name = os.name');
    [osRequest, environmentsRequest].forEach((request) => {
      expect(fromOf(request)).toBe(MOBILE_CRASH_GROUPS_READ_PATTERN);
      // On any OS and release
      expect(filtersOf(request)).not.toContainEqual({ term: { 'os.name': 'iPadOS' } });
      expect(filtersOf(request)).not.toContainEqual({ term: { release: '8.4.0' } });
    });
    // The OS picker follows the environment filter; the environment picker lists every environment.
    expect(JSON.stringify(osRequest.filter)).toContain('staging');
    expect(JSON.stringify(environmentsRequest.filter)).not.toContain('staging');
  });
});
