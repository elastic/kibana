/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { mobileTimeFilter } from '../../lib/esql';
import type { FilterValue } from '../../../common/filter_values';
import { getMobileReleases } from './get_mobile_releases';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = 40 * DAY;
const END = 41 * DAY;

type Row = Record<string, unknown>;

type QueryKind = 'reports' | 'stats' | 'other' | 'series' | 'seen';

/** Which of the route's queries a request is, by what only it has. */
const kindOf = (query: string): QueryKind => {
  if (query.includes('STATS anrs = COUNT(*)')) {
    return 'reports';
  }
  if (query.includes('TBUCKET(')) {
    return 'series';
  }
  if (query.includes('WHERE NOT (')) {
    return 'other';
  }
  if (query.includes('STATS BY release')) {
    return 'seen';
  }
  return 'stats';
};

/** Answers each query with its rows, whatever order the parallel ones run in, and the buckets. */
const setup = ({
  buckets = [],
  // The application reports freezes unless a test says otherwise
  reports = [{ anrs: 1, hangs: 0 }],
  failsReports = false,
  ...rows
}: Partial<Record<QueryKind, Row[]>> & { buckets?: number[]; failsReports?: boolean }) => {
  const { client, esClient } = createTracedEsClientMock();
  const logger = loggingSystemMock.createLogger();
  const rowsOf: Partial<Record<QueryKind, Row[]>> = { reports, ...rows };
  client.esql.query.mockImplementation(async (request) => {
    const kind = kindOf(String(request.query));
    if (failsReports && kind === 'reports') {
      throw new Error('search timed out');
    }
    return esqlResponse(rowsOf[kind] ?? []) as never;
  });
  client.search.mockResolvedValue({
    aggregations: { buckets: { buckets: buckets.map((key) => ({ key, doc_count: 0 })) } },
  } as never);
  const run = (release?: FilterValue[]) =>
    getMobileReleases({
      esClient,
      filters: { serviceName: 'shop-mobile', filters: release ? { release } : {} },
      start: START,
      end: END,
      environment: 'production',
      timeZone: 'America/New_York',
      logger,
    });
  const requests = (kind: QueryKind) =>
    client.esql.query.mock.calls
      .map(([request]) => request)
      .filter((request) => kindOf(String(request.query)) === kind);
  return { client, run, requests, logger };
};

/** A row of the stats query: a release of Android sessions, first seen in the range unless set. */
const stats = (
  release: string,
  sessions: number,
  { exceptions = 0, crashedSessions = 0, users = 1, firstSeen = START + HOUR } = {}
) => ({
  release,
  sessions,
  users,
  exceptions,
  crashed_sessions: crashedSessions,
  android_sessions: sessions,
  first_seen: new Date(firstSeen).toISOString(),
});

describe('getMobileReleases', () => {
  it('has nothing without releases, and asks no more queries', async () => {
    const { client, run } = setup({});

    const response = await run();

    expect(response).toEqual({
      histogram: expect.objectContaining({ start: START, end: END }),
      releases: [],
      series: [],
      markers: [],
    });
    // The stats, and whether the application reports freezes
    expect(client.esql.query).toHaveBeenCalledTimes(2);
  });

  it('lists the top 5 of 7 releases by sessions, and the rest as "Other" last, from its own query', async () => {
    const { run, requests } = setup({
      // One more than the top, so some are left for "Other"
      stats: ['1', '2', '3', '4', '5', '6'].map((release, index) =>
        stats(release, 500 - index * 10)
      ),
      other: [{ sessions: 900, users: 40, exceptions: 0 }],
    });

    const { releases } = await run();

    expect(releases.map(({ release, isOther }) => [release, isOther])).toEqual([
      ['1', false],
      ['2', false],
      ['3', false],
      ['4', false],
      ['5', false],
      ['', true],
    ]);
    expect(releases[5]).toEqual(expect.objectContaining({ sessions: 900, users: 40 }));
    const [statsRequest] = requests('stats');
    const [otherRequest] = requests('other');
    expect(statsRequest.query).toContain('LIMIT 6');
    expect(statsRequest.query).toContain('SORT sessions DESC, release DESC');
    expect(otherRequest.query).toContain(
      'WHERE NOT (`service.version` IN ("1", "2", "3", "4", "5"))'
    );
  });

  it('has no "Other", nor its query, when every release is in the top', async () => {
    const { run, requests } = setup({
      stats: [stats('1', 300), stats('2', 200), stats('3', 100)],
    });

    const { releases } = await run();

    expect(releases.map(({ release }) => release)).toEqual(['1', '2', '3']);
    expect(requests('other')).toHaveLength(0);
  });

  it('keeps releases with equal sessions in the same order, the highest first', async () => {
    const { run } = setup({
      stats: [stats('1.0.0', 100), stats('2.0.0', 100), stats('1.5.0', 100)],
    });

    const { releases } = await run();

    expect(releases.map(({ release }) => release)).toEqual(['2.0.0', '1.5.0', '1.0.0']);
  });

  it('shows crash and error rates from 100 sessions: 99 has none', async () => {
    const { run } = setup({
      stats: [
        stats('1', 100, { exceptions: 25, crashedSessions: 1, users: 10 }),
        stats('2', 99, { exceptions: 25, crashedSessions: 1, users: 9 }),
      ],
    });

    const { releases } = await run();

    expect(releases).toEqual([
      {
        release: '1',
        isOther: false,
        sessions: 100,
        users: 10,
        crashRate: 0.01,
        errorRate: 0.25,
        freezesReported: true,
        freezeRate: 0,
        coldStart: null,
        coldStarts: 0,
      },
      {
        release: '2',
        isOther: false,
        sessions: 99,
        users: 9,
        crashRate: null,
        errorRate: null,
        freezesReported: true,
        freezeRate: null,
        coldStart: null,
        coldStarts: 0,
      },
    ]);
  });

  it('shows the average cold start of each release and "Other" from 100 sessions, with its count', async () => {
    const { run, requests } = setup({
      stats: [
        {
          ...stats('3.0.0', 400),
          cold_start: 2600,
          cold_starts: 120,
          warm_start: 600,
          warm_starts: 80,
        },
        { ...stats('2.0.0', 300), cold_start: 1400, cold_starts: 90 },
        stats('1.0.0', 200),
        stats('0.8.0', 150),
        stats('0.7.0', 120),
        // One more than the top, so some are left for "Other"
        stats('0.6.0', 110),
      ],
      other: [{ sessions: 900, users: 40, exceptions: 0, cold_start: 1700, cold_starts: 250 }],
    });

    const { releases } = await run();

    expect(
      releases.map(({ release, coldStart, coldStarts }) => [release, coldStart, coldStarts])
    ).toEqual([
      ['3.0.0', 2600, 120],
      ['2.0.0', 1400, 90],
      // No cold starts
      ['1.0.0', null, 0],
      ['0.8.0', null, 0],
      ['0.7.0', null, 0],
      ['', 1700, 250],
    ]);
    // Both queries average the starts of the group
    [...requests('stats'), ...requests('other')].forEach(({ query }) =>
      expect(query).toContain('cold_start = AVG(cold_start_ms), cold_starts = COUNT(cold_start_ms)')
    );
  });

  it('shows the share of sessions with a freeze of each release and "Other" from 100 sessions, clamped', async () => {
    const { run, requests } = setup({
      stats: [
        { ...stats('6', 400), anr_sessions: 6 },
        // A `COUNT_DISTINCT` estimate above the sessions
        { ...stats('5', 300), anr_sessions: 301 },
        stats('4', 200),
        stats('3', 150),
        { ...stats('2', 99), anr_sessions: 3 },
        // One more than the top, so some are left for "Other"
        stats('1', 50),
      ],
      other: [{ sessions: 200, users: 40, exceptions: 0, android_sessions: 200, anr_sessions: 2 }],
    });

    const { releases } = await run();

    expect(releases.map(({ release, freezeRate }) => [release, freezeRate])).toEqual([
      ['6', 0.015],
      ['5', 1],
      ['4', 0],
      ['3', 0],
      ['2', null],
      ['', 0.01],
    ]);
    [...requests('stats'), ...requests('other')].forEach(({ query }) =>
      expect(query).toContain(
        'anr_sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))) WHERE TO_STRING(`attributes.elastic.error.kind`) == "anr"'
      )
    );
  });

  it('reads the freeze reports first, so the stats skip the platform split when both kinds are reported', async () => {
    const { client, run, requests } = setup({
      reports: [{ anrs: 1, hangs: 2 }],
      stats: [{ ...stats('1', 400), anr_sessions: 6, hang_sessions: 2 }],
    });

    const { releases } = await run();

    expect(
      releases.map(({ freezesReported, freezeRate }) => [freezesReported, freezeRate])
    ).toEqual([[true, 0.02]]);
    expect(kindOf(String(client.esql.query.mock.calls[0][0].query))).toBe('reports');
    const [{ query }] = requests('stats');
    expect(query).not.toContain('android_sessions');
    expect(query).not.toContain('ios_sessions');
    expect(query).toContain('hang_sessions = COUNT_DISTINCT(');
  });

  it('counts only the sessions of the platforms whose SDK reported their freezes', async () => {
    const { run } = setup({
      // Hangs on iOS, but never an ANR on Android
      reports: [{ anrs: 0, hangs: 2 }],
      stats: [
        // Both platforms: the rate is of the iOS sessions only
        {
          ...stats('3', 500),
          android_sessions: 300,
          ios_sessions: 200,
          anr_sessions: 9,
          hang_sessions: 4,
        },
        // Android only: no confident 0%
        stats('2', 400),
        // iOS only, but below the floor
        { ...stats('1', 300), android_sessions: 0, ios_sessions: 90, hang_sessions: 1 },
      ],
    });

    const { releases } = await run();

    expect(
      releases.map(({ release, freezesReported, freezeRate }) => [
        release,
        freezesReported,
        freezeRate,
      ])
    ).toEqual([
      ['3', true, 0.02],
      ['2', false, null],
      ['1', true, null],
    ]);
  });

  it('has no freeze rate while the application reports no freeze, not a 0%', async () => {
    const { run, requests } = setup({
      reports: [{ anrs: 0, hangs: 0 }],
      stats: [stats('2', 400), stats('1', 300)],
    });

    const { releases } = await run();

    expect(
      releases.map(({ freezesReported, freezeRate }) => [freezesReported, freezeRate])
    ).toEqual([
      [false, null],
      [false, null],
    ]);
    // Of the whole application, over the range or the 30 days before its end
    const [request] = requests('reports');
    expect(request.params).toEqual([{ service_name: 'shop-mobile' }]);
    expect(JSON.stringify(request.filter)).toContain(`"gte":${END - 30 * DAY}`);
  });

  it("keeps the release health without freeze rates when whether the application reports them can't be read", async () => {
    const { run, logger } = setup({
      failsReports: true,
      stats: [{ ...stats('1', 400, { crashedSessions: 4 }), anr_sessions: 8 }],
    });

    const { releases } = await run();

    expect(
      releases.map(({ crashRate, freezesReported, freezeRate }) => [
        crashRate,
        freezesReported,
        freezeRate,
      ])
    ).toEqual([[0.01, null, null]]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('search timed out'));
  });

  it("holds a release's cold start back below 100 sessions, as its error rate", async () => {
    const { run } = setup({
      stats: [{ ...stats('1', 99), cold_start: 1500, cold_starts: 30 }],
    });

    const { releases } = await run();

    expect(releases[0]).toEqual(
      expect.objectContaining({ errorRate: null, coldStart: null, coldStarts: 30 })
    );
  });

  it('runs every query at once for the included releases, each its own group', async () => {
    const { client, run, requests } = setup({
      stats: [stats('2.0.0', 300, { exceptions: 3 }), stats('1.0.0', 200)],
    });

    const { releases } = await run([
      { value: '2.0.0', exclude: false },
      { value: '1.0.0', exclude: false },
    ]);

    expect(releases.map(({ release }) => release)).toEqual(['2.0.0', '1.0.0']);
    // Stats, series, seen before and the freeze reports, without "Other"
    expect(client.esql.query).toHaveBeenCalledTimes(4);
    expect(requests('stats')[0].query).toContain('WHERE `service.version` IN ("2.0.0", "1.0.0")');
    expect(requests('stats')[0].query).toContain('LIMIT 2');
    expect(requests('series')[0].query).toContain('IN ("2.0.0", "1.0.0")');
  });

  it('ranks the top releases and "Other" among those an exclusion leaves', async () => {
    const { run, requests } = setup({
      stats: ['6', '5', '4', '3', '2', '1'].map((release) => stats(release, 100)),
      other: [{ sessions: 100, users: 1, exceptions: 0 }],
    });

    const { releases } = await run([{ value: '0', exclude: true }]);

    expect(releases.map(({ isOther }) => isOther)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    [...requests('stats'), ...requests('other')].forEach(({ query }) =>
      expect(query).toContain('NOT (`service.version` IN ("0"))')
    );
  });

  it('gives each release its points by bucket, with crash and error rates where it has sessions', async () => {
    const { run } = setup({
      stats: [stats('1', 300)],
      series: [
        {
          release_group: '1',
          bucket: new Date(START + HOUR).toISOString(),
          sessions: 40,
          crashed_sessions: 2,
          exceptions: 20,
        },
        { release_group: '1', bucket: new Date(START).toISOString(), sessions: 50, exceptions: 0 },
      ],
    });

    const { series } = await run();

    expect(series.map(({ release, isOther }) => ({ release, isOther }))).toEqual([
      { release: '1', isOther: false },
    ]);
    expect(series[0].points).toEqual(
      expect.arrayContaining([
        { timestamp: START, sessions: 50, crashRate: 0, errorRate: 0 },
        { timestamp: START + HOUR, sessions: 40, crashRate: 0.05, errorRate: 0.5 },
      ])
    );
  });

  it('gives every release every bucket of the range, an empty one with no sessions nor rate', async () => {
    const { run } = setup({
      buckets: [START, START + HOUR, START + 2 * HOUR],
      stats: [stats('1', 300), stats('2', 200)],
      // Release 2 has no documents in the first bucket, release 1 none in the second
      series: [
        { release_group: '1', bucket: new Date(START).toISOString(), sessions: 50, exceptions: 5 },
        {
          release_group: '2',
          bucket: new Date(START + HOUR).toISOString(),
          sessions: 20,
          exceptions: 0,
        },
      ],
    });

    const { series } = await run();

    const empty = (timestamp: number) => ({
      timestamp,
      sessions: 0,
      crashRate: null,
      errorRate: null,
    });
    expect(series.map(({ points }) => points)).toEqual([
      [
        { timestamp: START, sessions: 50, crashRate: 0, errorRate: 0.1 },
        empty(START + HOUR),
        empty(START + 2 * HOUR),
      ],
      [
        empty(START),
        { timestamp: START + HOUR, sessions: 20, crashRate: 0, errorRate: 0 },
        empty(START + 2 * HOUR),
      ],
    ]);
  });

  it('asks Elasticsearch for the buckets of the range in the time zone, the empty ones too', async () => {
    const { client, run } = setup({ stats: [stats('1', 300)] });

    await run();

    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        size: 0,
        query: { match_none: {} },
        aggs: {
          buckets: {
            date_histogram: expect.objectContaining({
              time_zone: 'America/New_York',
              min_doc_count: 0,
              // The range is half-open; `extended_bounds` includes its max
              extended_bounds: { min: START, max: END - 1 },
            }),
          },
        },
      }),
      expect.anything()
    );
  });

  it("buckets the series in the user's time zone, sorted and capped, and only the series", async () => {
    const { run, requests } = setup({ stats: [stats('1', 300)] });

    await run();

    const [seriesRequest] = requests('series');
    expect(seriesRequest.time_zone).toBe('America/New_York');
    // Above ES|QL's default of 1,000 rows, which a long range of daily buckets passes
    expect(seriesRequest.query).toContain('SORT bucket ASC | LIMIT 10000');
    expect(seriesRequest.query).not.toContain('users');
    [...requests('stats'), ...requests('seen')].forEach((request) =>
      expect(request).not.toHaveProperty('time_zone')
    );
  });

  it('leaves the crash and error rates of a bucket below 10 sessions out: 9 has none', async () => {
    const { run } = setup({
      stats: [stats('1', 300)],
      series: [
        {
          release_group: '1',
          bucket: new Date(START).toISOString(),
          sessions: 10,
          crashed_sessions: 1,
          exceptions: 1,
        },
        {
          release_group: '1',
          bucket: new Date(START + HOUR).toISOString(),
          sessions: 9,
          crashed_sessions: 3,
          exceptions: 3,
        },
      ],
    });

    const { series } = await run();

    expect(series[0].points).toEqual(
      expect.arrayContaining([
        { timestamp: START, sessions: 10, crashRate: 0.1, errorRate: 0.1 },
        { timestamp: START + HOUR, sessions: 9, crashRate: null, errorRate: null },
      ])
    );
  });

  it('marks where releases first appear in the range, unless seen in the 30 days before it', async () => {
    const { run, requests } = setup({
      stats: [
        stats('1', 300, { firstSeen: START }),
        stats('2', 200, { firstSeen: START + 2 * HOUR }),
        stats('3', 100, { firstSeen: START + HOUR }),
      ],
      seen: [{ release: '1' }],
    });

    const { markers } = await run();

    expect(markers).toEqual([
      { release: '3', firstSeen: START + HOUR },
      { release: '2', firstSeen: START + 2 * HOUR },
    ]);
    // Only before the range, which the stats query already covers, with crashes dated and
    // attributed as in the range: a crash sent in the range by a release seen before it.
    const [seenRequest] = requests('seen');
    expect(seenRequest.filter).toEqual({
      bool: {
        filter: [
          mobileTimeFilter(START - 30 * DAY, START, 'production'),
          // The releases' documents, and every crash: an EDOT iOS report has its release in its text
          {
            bool: {
              should: [
                { terms: { 'service.version': ['1', '2', '3'] } },
                { terms: { event_name: ['app.crash', 'crash'] } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
    expect(seenRequest.query).toContain('LIKE "Incident Identifier:*"');
    // An iOS report without a release is a sighting of none, while the rates count it on its resource's
    expect(seenRequest.query).toContain('CASE(crash_release IS NULL');
    expect(requests('stats')[0].query).not.toContain('crash_release IS NULL');
    expect(seenRequest.params).toEqual([
      { service_name: 'shop-mobile' },
      { range_start: new Date(START - 30 * DAY).toISOString() },
      { range_end: new Date(START).toISOString() },
    ]);
    expect(requests('stats')[0].query).toContain('LIKE "Incident Identifier:*"');
    expect(requests('stats')[0].filter).toEqual(mobileTimeFilter(START, END, 'production'));
  });

  it('marks no release only EDOT iOS reports without a release attribute to in the range', async () => {
    const { run } = setup({
      stats: [stats('1', 300, { firstSeen: START }), { ...stats('2', 200), first_seen: null }],
    });

    const { releases, markers } = await run();

    expect(releases.map(({ release }) => release)).toEqual(['1', '2']);
    expect(markers).toEqual([{ release: '1', firstSeen: START }]);
  });
});
