/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getMobileFreezeRates } from './get_mobile_freeze_rates';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = 40 * DAY;

type QueryKind = 'reports' | 'anr' | 'hang' | 'device' | 'duration';

type Row = Record<string, unknown>;

const kindOf = (query: string): QueryKind => {
  if (query.includes('STATS anrs = COUNT(*)')) {
    return 'reports';
  }
  if (query.includes('BY duration_bin')) {
    return 'duration';
  }
  if (query.includes('BY device_model')) {
    return 'device';
  }
  return query.includes('hang_users') ? 'hang' : 'anr';
};

// The application reports both kinds of freezes unless a test says otherwise
const REPORTED: Row[] = [{ anrs: 3, hangs: 2 }];

const setup = (
  { reports = REPORTED, ...rows }: Partial<Record<QueryKind, Row[]>> = {},
  {
    days = 3,
    start = START,
    end = start + days * DAY,
  }: { days?: number; start?: number; end?: number } = {}
) => {
  const { client, esClient } = createTracedEsClientMock();
  const rowsOf: Partial<Record<QueryKind, Row[]>> = { reports, ...rows };
  client.esql.query.mockImplementation(
    async (request) => esqlResponse(rowsOf[kindOf(String(request.query))] ?? []) as never
  );
  const run = () =>
    getMobileFreezeRates({
      esClient,
      filters: {
        serviceName: 'shop-mobile',
        filters: { os: [{ value: 'Android', exclude: false }] },
      },
      start,
      end,
      environment: 'production',
      timeZone: 'Europe/Madrid',
    });
  const requests = (kind: QueryKind) =>
    client.esql.query.mock.calls
      .map(([request]) => request)
      .filter((request) => kindOf(String(request.query)) === kind);
  return { client, run, requests };
};

const day = (index: number) => new Date(START + index * DAY).toISOString();

describe('getMobileFreezeRates', () => {
  it('has no rates and no device models without users, and every hang duration bin empty', async () => {
    const { run } = setup();

    expect(await run()).toEqual({
      anr: {
        hasUsers: false,
        isReported: true,
        isDaily: true,
        histogram: { interval: { value: 1, unit: 'd' }, start: START, end: START + 3 * DAY },
        points: [],
        rate: null,
      },
      hang: { isReported: true, users: 0, sessions: 0, userRate: null, sessionRate: null },
      devices: [],
      hangDurations: [
        { bin: 'under_1s', hangs: 0 },
        { bin: '1s_to_2s', hangs: 0 },
        { bin: '2s_to_5s', hangs: 0 },
        { bin: '5s_and_over', hangs: 0 },
      ],
      hangThresholds: [],
    });
  });

  it('sums the hangs per bin across thresholds, and lists the thresholds lowest first', async () => {
    const { run, requests } = setup({
      duration: [
        { duration_bin: 'under_1s', threshold: 2000, hangs: 3 },
        { duration_bin: 'under_1s', threshold: 250, hangs: 4 },
        { duration_bin: '5s_and_over', threshold: 250, hangs: 1 },
        // From an SDK that doesn't report its threshold
        { duration_bin: '2s_to_5s', threshold: null, hangs: 2 },
      ],
    });

    const { hangDurations, hangThresholds } = await run();

    expect(hangDurations).toEqual([
      { bin: 'under_1s', hangs: 7 },
      { bin: '1s_to_2s', hangs: 0 },
      { bin: '2s_to_5s', hangs: 2 },
      { bin: '5s_and_over', hangs: 1 },
    ]);
    expect(hangThresholds).toEqual([250, 2000]);
    // Hangs are logs, so the traces aren't read, and Lucene skips the logs without a kind
    const [request] = requests('duration');
    expect(request.query).toContain('FROM logs-*.otel-* |');
    expect(request.query).not.toContain('traces-');
    expect(request.filter).toEqual({
      bool: {
        filter: [
          expect.objectContaining({ bool: expect.anything() }),
          { exists: { field: 'attributes.elastic.error.kind' } },
        ],
      },
    });
  });

  it('shares the iOS users and sessions with a hang', async () => {
    const { run, requests } = setup({
      hang: [{ users: 200, sessions: 1000, hang_users: 20, hang_sessions: 50 }],
    });

    expect((await run()).hang).toEqual({
      isReported: true,
      users: 200,
      sessions: 1000,
      userRate: 0.1,
      sessionRate: 0.05,
    });
    expect(requests('hang')[0].query).toContain('| WHERE platform == "ios" |');
  });

  it('holds the hang shares back below 20 iOS users and 100 iOS sessions', async () => {
    const { run } = setup({
      hang: [{ users: 19, sessions: 100, hang_users: 1, hang_sessions: 1 }],
    });

    expect((await run()).hang).toEqual(
      expect.objectContaining({ userRate: null, sessionRate: 0.01 })
    );
  });

  it('holds the hang share of sessions back below 100 iOS sessions', async () => {
    const { run } = setup({
      hang: [{ users: 20, sessions: 99, hang_users: 1, hang_sessions: 1 }],
    });

    expect((await run()).hang).toEqual(
      expect.objectContaining({ userRate: 0.05, sessionRate: null })
    );
  });

  it("averages the daily ANR rates, as Google Play's, skipping days without users", async () => {
    const { run, requests } = setup({
      anr: [
        { bucket: day(0), users: 1000, anr_users: 2 },
        { bucket: day(1), users: 500, anr_users: 4 },
        { bucket: day(2), users: 0, anr_users: 0 },
      ],
    });

    const { anr } = await run();

    expect(anr.hasUsers).toBe(true);
    expect(anr.points).toEqual([
      { timestamp: START, users: 1000, anrUsers: 2, rate: 0.002 },
      { timestamp: START + DAY, users: 500, anrUsers: 4, rate: 0.008 },
    ]);
    expect(anr.rate).toBeCloseTo(0.005);
    const [request] = requests('anr');
    expect(request.query).toContain('BY bucket = BUCKET(@timestamp, 1 day)');
    // The days start at midnight where the user is
    expect(request.time_zone).toBe('Europe/Madrid');
  });

  it('leaves the days under 10 users out, and the days the range cuts out of the average', async () => {
    // From noon, so the first and last days are halves
    const { run } = setup(
      {
        anr: [
          { bucket: day(0), users: 1000, anr_users: 50 },
          { bucket: day(1), users: 1000, anr_users: 2 },
          // One ANR among a handful of users
          { bucket: day(2), users: 5, anr_users: 1 },
          { bucket: day(3), users: 400, anr_users: 0 },
        ],
      },
      { start: START + 12 * HOUR }
    );

    const { anr } = await run();

    expect(anr.points.map(({ timestamp }) => timestamp)).toEqual([
      START,
      START + DAY,
      START + 3 * DAY,
    ]);
    expect(anr.rate).toBe(0.002);
  });

  it('has no ANR rate when no day whole in the range has 10 users', async () => {
    const { run } = setup(
      {
        anr: [
          { bucket: day(0), users: 1000, anr_users: 50 },
          { bucket: day(1), users: 9, anr_users: 1 },
          { bucket: day(2), users: 9, anr_users: 0 },
        ],
      },
      { start: START + 12 * HOUR }
    );

    const { anr } = await run();

    expect(anr).toEqual(expect.objectContaining({ hasUsers: true, rate: null }));
    expect(anr.points).toHaveLength(1);
  });

  it('gives a range under 2 days one ANR rate, without points', async () => {
    const { run, requests } = setup({ anr: [{ users: 400, anr_users: 2 }] }, { days: 1 });

    const { anr } = await run();

    expect(anr).toEqual(expect.objectContaining({ isDaily: false, points: [], rate: 0.005 }));
    expect(requests('anr')[0].query).not.toContain('BUCKET(');
  });

  it('has no ANR rate in a range under 2 days below 20 users', async () => {
    const { run } = setup({ anr: [{ users: 19, anr_users: 1 }] }, { days: 1 });

    expect((await run()).anr).toEqual(expect.objectContaining({ hasUsers: true, rate: null }));
  });

  it('clamps an ANR rate the COUNT_DISTINCT estimates put above 1', async () => {
    const { run } = setup({ anr: [{ bucket: day(0), users: 3000, anr_users: 3005 }] });

    const { anr } = await run();

    expect(anr.points[0].rate).toBe(1);
    expect(anr.rate).toBe(1);
  });

  it("averages a device model's daily ANR rates over the days whole in the range", async () => {
    const { run, requests } = setup({
      device: [
        { device_model: 'Galaxy A14', users: 100.4, anr_users: 12.6, rate: 0.13 },
        // No day with 10 users
        { device_model: 'Pixel 4a', users: 6.5, anr_users: 1, rate: null },
      ],
    });

    expect((await run()).devices).toEqual([
      { model: 'Galaxy A14', users: 100, anrUsers: 13, rate: 0.13 },
      { model: 'Pixel 4a', users: 7, anrUsers: 1, rate: null },
    ]);
    const [request] = requests('device');
    expect(request.query).toContain(
      'BY bucket = BUCKET(@timestamp, 1 day), device_model = COALESCE('
    );
    expect(request.query).toContain(
      'WHERE device_model IS NOT NULL AND bucket >= TO_DATETIME(?range_start) AND bucket < TO_DATETIME(?range_end)'
    );
    expect(request.query).toContain(
      'EVAL rate = CASE(users >= 10, LEAST(TO_DOUBLE(anr_users) / users, 1.0), NULL)'
    );
    // The users over the days the rate averages, or over every day without one
    expect(request.query).toContain(
      'STATS rated_users = AVG(users) WHERE rate IS NOT NULL, rated_anr_users = AVG(anr_users) WHERE rate IS NOT NULL, users = AVG(users), anr_users = AVG(anr_users), rate = AVG(rate) BY device_model | EVAL users = COALESCE(rated_users, users), anr_users = COALESCE(rated_anr_users, anr_users) | DROP rated_users, rated_anr_users'
    );
    expect(request.params).toContainEqual({ range_start: day(0) });
    // Up to the Madrid midnight that starts the range end's day, an hour before UTC's in February
    expect(request.params).toContainEqual({
      range_end: new Date(START + 3 * DAY - HOUR).toISOString(),
    });
    expect(request.time_zone).toBe('Europe/Madrid');
  });

  it('counts the days whole in the range in local time, 23 hours long when the clocks change', async () => {
    // Madrid springs forward on March 29th, 2026: that day lasts 23 hours
    const [march27, march28, march29, march30] = [
      '2026-03-27T00:00:00+01:00',
      '2026-03-28T00:00:00+01:00',
      '2026-03-29T00:00:00+01:00',
      '2026-03-30T00:00:00+02:00',
    ].map(Date.parse);
    const bucketOf = (timestamp: number) => new Date(timestamp).toISOString();
    const { run, requests } = setup(
      {
        anr: [
          { bucket: bucketOf(march27), users: 100, anr_users: 1 },
          { bucket: bucketOf(march28), users: 100, anr_users: 1 },
          { bucket: bucketOf(march29), users: 100, anr_users: 4 },
        ],
      },
      // Up to Madrid's midnight of March 30th, so March 29th is whole
      { start: march27, end: march30 }
    );

    const { anr } = await run();

    expect(anr.rate).toBeCloseTo(0.02);
    expect(requests('device')[0].params).toContainEqual({ range_end: bucketOf(march30) });
  });

  it("holds a device model's ANR rate back below 20 users in a range under 2 days", async () => {
    const { run, requests } = setup(
      {
        device: [
          { device_model: 'Galaxy A14', users: 3000, anr_users: 3005 },
          { device_model: 'Pixel 4a', users: 19, anr_users: 1 },
        ],
      },
      { days: 1 }
    );

    expect((await run()).devices).toEqual([
      { model: 'Galaxy A14', users: 3000, anrUsers: 3005, rate: 1 },
      { model: 'Pixel 4a', users: 19, anrUsers: 1, rate: null },
    ]);
    expect(requests('device')[0].query).not.toContain('BUCKET(');
  });

  it('leaves the rates of a platform out while the application reports none of its freezes', async () => {
    const { run, requests } = setup({
      reports: [{ anrs: 0, hangs: 0 }],
      anr: [{ users: 1000, anr_users: 0 }],
      hang: [{ users: 200, sessions: 1000, hang_users: 0, hang_sessions: 0 }],
    });

    const { anr, hang, devices } = await run();

    expect(anr).toEqual(
      expect.objectContaining({
        hasUsers: true,
        isReported: false,
        isDaily: true,
        points: [],
        rate: null,
      })
    );
    expect(hang).toEqual({
      isReported: false,
      users: 200,
      sessions: 1000,
      userRate: null,
      sessionRate: null,
    });
    expect(devices).toEqual([]);
    // Only whether the platforms have users is read: over the range, without the device models
    expect(requests('anr')[0].query).not.toContain('BUCKET(');
    expect(requests('device')).toHaveLength(0);
    expect(requests('duration')).toHaveLength(0);
  });

  it('reads whether the application reports its freezes before their rates', async () => {
    const { client, run } = setup();
    let resolveReports: () => void = () => {};
    const reportsRead = new Promise<void>((resolve) => {
      resolveReports = resolve;
    });
    client.esql.query.mockImplementationOnce(async () => {
      await reportsRead;
      return esqlResponse(REPORTED) as never;
    });

    const response = run();
    await new Promise(setImmediate);

    expect(client.esql.query).toHaveBeenCalledTimes(1);
    resolveReports();
    await response;
    expect(client.esql.query).toHaveBeenCalledTimes(5);
  });

  it('looks for freezes of the whole application over the range or the 30 days before its end', async () => {
    const { run, requests } = setup();

    await run();

    const [request] = requests('reports');
    expect(request.query).toContain('FROM logs-*.otel-* |');
    expect(request.query).toContain(
      '| STATS anrs = COUNT(*) WHERE TO_STRING(`attributes.elastic.error.kind`) == "anr", hangs = COUNT(*) WHERE TO_STRING(`attributes.elastic.error.kind`) == "hang"'
    );
    // Not of the OS or release filters
    expect(request.params).toEqual([{ service_name: 'shop-mobile' }]);
    expect(request.filter).toEqual({
      bool: {
        filter: [
          {
            bool: {
              filter: [
                {
                  range: {
                    '@timestamp': {
                      gte: START + 3 * DAY - 30 * DAY,
                      lt: START + 3 * DAY,
                      format: 'epoch_millis',
                    },
                  },
                },
                expect.anything(),
              ],
            },
          },
          { exists: { field: 'attributes.elastic.error.kind' } },
        ],
      },
    });
  });

  it('reads the logs and traces of the filters at once, within the range and environment', async () => {
    const { client, run, requests } = setup();

    await run();

    expect(client.esql.query).toHaveBeenCalledTimes(5);
    client.esql.query.mock.calls
      .filter(([request]) => kindOf(String(request.query)) !== 'reports')
      .forEach(([request]) => {
        expect(request.params).toEqual(expect.arrayContaining([{ service_name: 'shop-mobile' }]));
        expect(request.query).toContain('`resource.attributes.os.name` IN ("Android")');
      });
    [...requests('anr'), ...requests('hang'), ...requests('device')].forEach((request) => {
      // Every user counts, not only those with a log
      expect(request.query).toContain('FROM traces-*.otel-*, logs-*.otel-* |');
      expect(request.filter).toEqual({
        bool: {
          filter: [
            {
              range: {
                '@timestamp': { gte: START, lt: START + 3 * DAY, format: 'epoch_millis' },
              },
            },
            expect.anything(),
          ],
        },
      });
    });
  });
});
