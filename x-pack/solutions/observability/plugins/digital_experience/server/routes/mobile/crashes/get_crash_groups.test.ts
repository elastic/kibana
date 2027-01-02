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
import { getCrashFilterOptions, getCrashGroups } from './get_crash_groups';
import { LOCAL_INDICES } from '../../../../common/indices';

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

type Rows = ReadonlyArray<Record<string, unknown>>;

type CrashGroupsQuery = 'groups' | 'history' | 'latest' | 'labels';

/** Which of `getCrashGroups`' queries a request is, whatever order they are issued in. */
const queryOf = ({ query }: { query: string }): CrashGroupsQuery => {
  const from = fromOf({ query });
  if (from === MOBILE_SESSIONS_READ_PATTERN) return 'latest';
  if (from === MOBILE_CRASH_GROUPS_READ_PATTERN) {
    return query.includes('WHERE fingerprint IN') ? 'history' : 'groups';
  }
  return 'labels';
};

/** Answers each query with its rows, and the ones given none with no rows. */
const answerWith = (
  client: ReturnType<typeof createClient>['client'],
  answers: Partial<Record<CrashGroupsQuery, Rows>>
) => {
  client.esql.query.mockImplementation(((request: { query: string }) =>
    Promise.resolve(esqlResponse(answers[queryOf(request)] ?? []))) as never);
};

/** The requests of one of the queries, in the order they were issued. */
const requestsOf = (client: ReturnType<typeof createClient>['client'], kind: CrashGroupsQuery) =>
  client.esql.query.mock.calls.flatMap(([request]) => (queryOf(request) === kind ? [request] : []));

/** The groups, their history and their labels, without the newest release's sessions. */
const WITHOUT_LATEST_RELEASE = ['groups', 'history', 'labels'];

/** The kinds of queries issued, sorted, as the history and the labels are issued together. */
const queriesOf = (client: ReturnType<typeof createClient>['client']) =>
  client.esql.query.mock.calls.map(([request]) => queryOf(request)).sort();

describe('getCrashGroups', () => {
  it('has no groups, and runs no other query, without crash group summaries', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockResolvedValue(esqlResponse([]));

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups).toEqual([]);
    expect(client.esql.query).toHaveBeenCalledTimes(1);
  });

  it('reads the summaries, and the logs only for the messages of the groups listed', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe')],
      history: [historyRow('npe')],
      latest: [{ latest_release: '4.2.0' }],
    });

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    const froms = client.esql.query.mock.calls.map(([request]) => fromOf(request) ?? '');
    expect(froms.filter((from) => !from.includes('logs')).sort()).toEqual(
      [
        MOBILE_CRASH_GROUPS_READ_PATTERN,
        MOBILE_CRASH_GROUPS_READ_PATTERN,
        MOBILE_SESSIONS_READ_PATTERN,
      ].sort()
    );
    expect(froms.filter((from) => from.includes('logs'))).toHaveLength(1);
  });

  it('fails without an unhandled rejection when the labels fail while the history is pending', async () => {
    const { client, esClient } = createClient();
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    client.esql.query.mockImplementation(((request: { query: string }) => {
      const kind = queryOf(request);
      if (kind === 'groups') return Promise.resolve(esqlResponse([groupRow('npe')]));
      if (kind === 'history') return new Promise(() => {});
      return Promise.reject(new Error('labels failed'));
    }) as never);

    const pending = getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });
    pending.catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    process.off('unhandledRejection', unhandled);

    expect(requestsOf(client, 'labels')).toHaveLength(1);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('fails when the labels fail', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockImplementation(((request: { query: string }) => {
      const kind = queryOf(request);
      if (kind === 'groups') return Promise.resolve(esqlResponse([groupRow('npe')]));
      if (kind === 'history') return Promise.resolve(esqlResponse([historyRow('npe')]));
      if (kind === 'latest') return Promise.resolve(esqlResponse([{ latest_release: '4.2.0' }]));
      return Promise.reject(new Error('labels failed'));
    }) as never);

    await expect(
      getCrashGroups({
        summariesFrom: SUMMARIES_FROM,
        esClient,
        indices: LOCAL_INDICES,
        filters: { serviceName: 'trailmap-android' },
        start: START,
        end: END,
      })
    ).rejects.toThrow('labels failed');
  });

  it('asks for the labels before the history has answered', async () => {
    const { client, esClient } = createClient();
    let resolveHistory: (response: never) => void = () => {};
    client.esql.query.mockImplementation(((request: { query: string }) => {
      const kind = queryOf(request);
      if (kind === 'groups') return Promise.resolve(esqlResponse([groupRow('npe')]));
      if (kind === 'history') {
        return new Promise((resolve) => {
          resolveHistory = resolve;
        });
      }
      return Promise.resolve(
        esqlResponse([{ fingerprint: 'npe', message: 'TrackRecorder is null' }])
      );
    }) as never);

    const pending = getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(requestsOf(client, 'history')).toHaveLength(1);
    expect(requestsOf(client, 'labels')).toHaveLength(1);
    expect(requestsOf(client, 'latest')).toHaveLength(0);

    resolveHistory(esqlResponse([historyRow('npe')]));
    const [group] = await pending;
    expect(group.message).toBe('TrackRecorder is null');
  });

  it('fails with the history, leaving no failure of the labels unhandled', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockImplementation(((request: { query: string }) => {
      const kind = queryOf(request);
      if (kind === 'groups') return Promise.resolve(esqlResponse([groupRow('npe')]));
      if (kind === 'history') return Promise.reject(new Error('history failed'));
      // The labels fail after the history, once nothing awaits them any more.
      return new Promise((_, reject) => setTimeout(() => reject(new Error('labels failed')), 10));
    }) as never);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);

    try {
      await expect(
        getCrashGroups({
          summariesFrom: SUMMARIES_FROM,
          esClient,
          indices: LOCAL_INDICES,
          filters: { serviceName: 'trailmap-android' },
          start: START,
          end: END,
        })
      ).rejects.toThrow('history failed');
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(requestsOf(client, 'labels')).toHaveLength(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it("reads each group's message and frame from its latest crash, in the session the summaries name", async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [
        groupRow('npe', { session_id: 'abc-1', last_seen: '2026-12-08T12:30:00.000Z' }),
        groupRow('oom', { session_id: 'def-2', last_seen: '2026-12-08T12:55:00.000Z' }),
      ],
      history: [historyRow('npe'), historyRow('oom')],
      latest: [{ latest_release: '4.2.0' }],
      labels: [{ fingerprint: 'npe', message: 'TrackRecorder is null' }],
    });

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups.map(({ fingerprint, message }) => [fingerprint, message])).toEqual([
      ['npe', 'TrackRecorder is null'],
      ['oom', null],
    ]);
    const [labelsRequest] = requestsOf(client, 'labels');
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
    answerWith(client, {
      groups: [
        groupRow('anr', { session_id: 'abc-1', last_seen: '2026-12-08T12:30:00.000Z' }),
        groupRow('hang', { session_id: null, last_seen: '2026-12-08T11:00:00.000Z' }),
      ],
      history: [historyRow('anr'), historyRow('hang')],
    });

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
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
      indices: LOCAL_INDICES,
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
    expect(query).toContain('FORK (WHERE whole');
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
    answerWith(client, {
      groups: [
        groupRow('npe'),
        groupRow('oom', {
          users: 2,
          events: 10,
          exception_type: 'java.lang.OutOfMemoryError',
          first_release: '4.1.0',
        }),
      ],
      history: [
        historyRow('npe'),
        historyRow('oom', {
          releases: ['4.1.0', '4.2.0'],
          first_seen: '2026-11-20T09:00:00.000Z',
          first_release: '4.1.0',
        }),
      ],
      latest: [{ 'service.name': 'trailmap-android', latest_release: '4.2.0' }],
      labels: [{ fingerprint: 'npe', message: 'TrackRecorder is null' }],
    });

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: {
        serviceName: 'trailmap-android',
        filters: { release: [{ value: '4.2.0', exclude: false }] },
      },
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
        isJavascript: false,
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

  it('marks the groups of fatal JavaScript errors', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [
        groupRow('js', { javascript_crashes: 2 }),
        groupRow('npe', { javascript_crashes: 0 }),
      ],
      history: [historyRow('js'), historyRow('npe')],
    });

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
      environment: 'production',
    });

    expect(groups.map(({ fingerprint, isJavascript }) => [fingerprint, isJavascript])).toEqual([
      ['js', true],
      ['npe', false],
    ]);
  });

  it("filters the groups by the crash's own release and OS, and the history by the environment and OS alone", async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe')],
      history: [historyRow('npe')],
      latest: [{ latest_release: '4.2.0' }],
    });
    const kuery = { match: { 'device.model.identifier': 'Pixel 8' } };

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: {
        serviceName: 'trailmap-android',
        filters: {
          os: [{ value: 'Android', exclude: false }],
          release: [{ value: '4.2.0', exclude: false }],
          country: [{ value: 'ES', exclude: false }],
        },
        kuery,
      },
      start: START,
      end: END,
      environment: 'production',
    });

    const [groupsRequest] = requestsOf(client, 'groups');
    const [historyRequest] = requestsOf(client, 'history');
    const [latestRequest] = requestsOf(client, 'latest');
    expect(filtersOf(groupsRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'trailmap-android' } },
        { terms: { kind: ['crash'] } },
        { terms: { 'os.name': ['Android'] } },
        { terms: { release: ['4.2.0'] } },
        kuery,
        { range: { times: { gte: START, lt: END, format: 'epoch_millis' } } },
      ])
    );
    // The first crash and the new check look 30 days back on the selected OS, whose builds can
    // number their releases apart, whatever the other page filters and the query, so a group is
    // never new for a device or country it only now reached.
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("npe")');
    expect(filtersOf(historyRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'trailmap-android' } },
        { terms: { 'os.name': ['Android'] } },
        { range: { times: { gte: END - 30 * DAY, lt: END, format: 'epoch_millis' } } },
      ])
    );
    // The newest release is the sessions' of the selected OS that started in the lookback.
    expect(filtersOf(latestRequest)).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'trailmap-android' } },
        { terms: { 'os.name': ['Android'] } },
        { range: { start_time: { gte: END - 30 * DAY, lt: END, format: 'epoch_millis' } } },
      ])
    );
    for (const request of [historyRequest, latestRequest]) {
      const filter = JSON.stringify(request.filter);
      expect(filter).toContain('production');
      expect(filter).not.toMatch(/4\.2\.0|"ES"|Pixel 8/);
    }
  });

  it.each([
    ['start after the lookback does', END - 10 * DAY],
    ['start is unknown', null],
  ])(
    'marks nothing new, nor reads the newest release, when the summaries %s',
    async (_, summariesFrom) => {
      const { client, esClient } = createClient();
      answerWith(client, { groups: [groupRow('npe')], history: [historyRow('npe')] });

      const [group] = await getCrashGroups({
        summariesFrom,
        esClient,
        indices: LOCAL_INDICES,
        filters: { serviceName: 'trailmap-android' },
        start: START,
        end: END,
      });

      // The group's crashes on an older release could be in weeks the summaries no longer hold
      expect(group.newInRelease).toBeNull();
      expect(queriesOf(client)).toEqual(WITHOUT_LATEST_RELEASE);
    }
  );

  it.each([
    ['ends yesterday', END - DAY, START - DAY, SUMMARIES_FROM + 75 * DAY, '4.2.0'],
    ['ends 3 days ago', END - 3 * DAY, START - 3 * DAY, SUMMARIES_FROM + 75 * DAY, '4.2.0'],
    ['is 60 days long, summaries cover its lookback', END, END - 60 * DAY, END - 65 * DAY, '4.2.0'],
    [
      'is 60 days long, summaries start inside its lookback',
      END,
      END - 60 * DAY,
      END - 40 * DAY,
      null,
    ],
  ])('for a range that %s', async (_, end, start, summariesFrom, expected) => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe')],
      history: [historyRow('npe')],
      latest: [{ latest_release: '4.2.0' }],
    });

    const [group] = await getCrashGroups({
      summariesFrom,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start,
      end,
    });

    expect(group.newInRelease).toBe(expected);
    if (expected === null) {
      expect(queriesOf(client)).toEqual(WITHOUT_LATEST_RELEASE);
    }
  });

  it('marks nothing new without a newest release', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe', { first_release: null })],
      history: [historyRow('npe', { releases: null, first_release: null })],
    });

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(group.firstSeen.release).toBeNull();
  });

  it('looks for older releases over the whole range when it is longer than the lookback', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe')],
      history: [historyRow('npe')],
      latest: [{ latest_release: '4.2.0' }],
    });
    const start = END - 90 * DAY;

    await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start,
      end: END,
    });

    const [historyRequest] = requestsOf(client, 'history');
    expect(filtersOf(historyRequest)).toContainEqual({
      range: { times: { gte: start, lt: END, format: 'epoch_millis' } },
    });
  });

  it('never marks new a group of EDOT iOS reports, whose fingerprint changes with every build', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('sigsegv', { exception_type: 'SIGSEGV', ios_reports: 2 }), groupRow('npe')],
      history: [
        historyRow('sigsegv', { first_seen: '2026-12-01T08:00:00.000Z' }),
        historyRow('npe'),
      ],
      latest: [{ latest_release: '4.2.0' }],
    });

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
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
    const [historyRequest] = requestsOf(client, 'history');
    expect(historyRequest.query).toContain('WHERE fingerprint IN ("sigsegv", "npe")');
    expect(historyRequest.query).toContain('ios_reports = COUNT(*) WHERE ios_report');
  });

  it("keeps the range's first crash of a group the lookback misses", async () => {
    const { client, esClient } = createClient();
    answerWith(client, { groups: [groupRow('npe')], latest: [{ latest_release: '4.2.0' }] });

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.firstSeen).toEqual({ time: '2026-12-08T12:05:00.000Z', release: '4.2.0' });
    expect(group.newInRelease).toBeNull();
  });

  it('never marks new a group with crashes without a release, which could be older', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe')],
      history: [historyRow('npe', { unversioned: 2 })],
    });

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    // No group can be new, so the newest release isn't looked for.
    expect(queriesOf(client)).toEqual(WITHOUT_LATEST_RELEASE);
  });

  it('never marks new a group whose EDOT iOS reports are only in the lookback', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('sigkill', { exception_type: 'SIGKILL' })],
      history: [historyRow('sigkill', { ios_reports: 1 })],
    });

    const [group] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'transit-companion' },
      start: START,
      end: END,
    });

    expect(group.newInRelease).toBeNull();
    expect(queriesOf(client)).toEqual(WITHOUT_LATEST_RELEASE);
  });

  it('looks for the newest release only once a group crashed on one release alone', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [groupRow('npe'), groupRow('oom')],
      history: [
        historyRow('npe', { releases: ['4.1.0', '4.2.0'] }),
        historyRow('oom', { releases: '4.2.0' }),
      ],
      latest: [{ latest_release: '4.2.0' }],
    });

    const groups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'trailmap-android' },
      start: START,
      end: END,
    });

    expect(groups.map(({ newInRelease }) => newInRelease)).toEqual([null, '4.2.0']);
    const [latestRequest] = requestsOf(client, 'latest');
    expect(latestRequest.query).toContain('latest_release');
  });

  it('groups the freezes by their kinds, with the top frame of each, none for a freeze without frames', async () => {
    const { client, esClient } = createClient();
    answerWith(client, {
      groups: [
        groupRow('hang', { exception_type: 'AppHang' }),
        groupRow('bare', { exception_type: 'AppHang' }),
      ],
      labels: [
        { fingerprint: 'hang', top_frame: 'RideIos PricingCache.recompute()' },
        { fingerprint: 'bare', top_frame: '' },
      ],
    });
    const freezeGroups = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'ride-ios' },
      start: START,
      end: END,
      kind: 'freezes',
    });
    answerWith(client, {
      groups: [groupRow('crash')],
      labels: [{ fingerprint: 'crash', top_frame: 'com.example.Feed.load(Feed.java)' }],
    });
    const [crashGroup] = await getCrashGroups({
      summariesFrom: SUMMARIES_FROM,
      esClient,
      indices: LOCAL_INDICES,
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
    const [freezesRequest, crashesRequest] = requestsOf(client, 'groups');
    expect(filtersOf(freezesRequest)).toContainEqual({ terms: { kind: ['anr', 'hang'] } });
    expect(filtersOf(crashesRequest)).toContainEqual({ terms: { kind: ['crash'] } });
  });
});

describe('getCrashFilterOptions', () => {
  it('lists the values of every filter and the environments that crashed, each filter whatever its own', async () => {
    const { client, esClient } = createClient();
    client.esql.query.mockImplementation(async ({ query }) =>
      esqlResponse(
        query.includes('STATS count = SUM(count) BY value')
          ? [
              { value: query.includes('EVAL value = release |') ? '8.4.0' : 'iOS', count: 3 },
              { value: null, count: 1 },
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
    const os = [{ value: 'iPadOS', exclude: false }];
    const release = [{ value: '8.4.0', exclude: false }];

    const { filterOptions, environments } = await getCrashFilterOptions({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'ride-ios', filters: { os, release } },
      start: START,
      end: END,
      environment: 'staging',
    });

    expect(filterOptions.release).toEqual([{ key: '8.4.0', count: 3 }]);
    expect(filterOptions.os).toEqual([{ key: 'iOS', count: 3 }]);
    expect(environments).toEqual(['production']);
    const requests = client.esql.query.mock.calls.map(([request]) => request);
    const releaseRequest = requests.find(({ query }) => query.includes('EVAL value = release |'));
    const osRequest = requests.find(({ query }) => query.includes('EVAL value = `os.name`'));
    const environmentsRequest = requests.find(({ query }) => query.includes('STATS docs ='));
    requests.forEach((request) => expect(fromOf(request)).toBe(MOBILE_CRASH_GROUPS_READ_PATTERN));
    // Each filter's options follow the other filters and the environment, but not its own
    expect(filtersOf(releaseRequest ?? {})).toContainEqual({ terms: { 'os.name': ['iPadOS'] } });
    expect(filtersOf(releaseRequest ?? {})).not.toContainEqual({ terms: { release: ['8.4.0'] } });
    expect(filtersOf(osRequest ?? {})).toContainEqual({ terms: { release: ['8.4.0'] } });
    expect(filtersOf(osRequest ?? {})).not.toContainEqual({ terms: { 'os.name': ['iPadOS'] } });
    expect(JSON.stringify(osRequest?.filter)).toContain('staging');
    // The environment picker lists every environment, on any OS and release
    expect(JSON.stringify(environmentsRequest?.filter)).not.toMatch(/staging|iPadOS|8\.4\.0/);
  });
});
