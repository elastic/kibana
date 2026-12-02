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

type QueryKind = 'anr' | 'hang' | 'device' | 'duration';

type Row = Record<string, unknown>;

const kindOf = (query: string): QueryKind => {
  if (query.includes('BY duration_bin')) {
    return 'duration';
  }
  if (query.includes('BY device_model')) {
    return 'device';
  }
  if (query.includes('hang_users')) {
    return 'hang';
  }
  return 'anr';
};

const setup = (rows: Partial<Record<QueryKind, Row[]>> = {}, days = 3) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockImplementation(
    async (request) => esqlResponse(rows[kindOf(String(request.query))] ?? []) as never
  );
  const run = () =>
    getMobileFreezeRates({
      esClient,
      filters: { serviceName: 'shop-mobile', osName: 'Android' },
      start: START,
      end: START + days * DAY,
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
  it('has no rates without users, and every hang duration bin empty', async () => {
    const { run } = setup();

    expect(await run()).toEqual({
      anr: {
        isDaily: true,
        histogram: { interval: { value: 1, unit: 'd' }, start: START, end: START + 3 * DAY },
        points: [],
        rate: null,
      },
      hang: { users: 0, sessions: 0, userRate: null, sessionRate: null },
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

  it("averages the daily ANR rates, as Google Play's, skipping days without users", async () => {
    const { run, requests } = setup({
      anr: [
        { bucket: day(0), users: 1000, anr_users: 2 },
        { bucket: day(1), users: 500, anr_users: 4 },
        { bucket: day(2), users: 0, anr_users: 0 },
      ],
    });

    const { anr } = await run();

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

  it('gives a range under 2 days one ANR rate, without points', async () => {
    const { run, requests } = setup({ anr: [{ users: 400, anr_users: 2 }] }, 1);

    const { anr } = await run();

    expect(anr).toEqual(expect.objectContaining({ isDaily: false, points: [], rate: 0.005 }));
    expect(requests('anr')[0].query).not.toContain('BUCKET(');
  });

  it('shares the iOS users and sessions with a hang', async () => {
    const { run } = setup({
      hang: [{ users: 200, sessions: 1000, hang_users: 20, hang_sessions: 50 }],
    });

    expect((await run()).hang).toEqual({
      users: 200,
      sessions: 1000,
      userRate: 0.1,
      sessionRate: 0.05,
    });
  });

  it("holds a device model's ANR rate back below 20 users", async () => {
    const { run } = setup({
      device: [
        { device_model: 'Galaxy A14', users: 100, anr_users: 13 },
        { device_model: 'Pixel 4a', users: 19, anr_users: 1 },
      ],
    });

    expect((await run()).devices).toEqual([
      { model: 'Galaxy A14', users: 100, anrUsers: 13, rate: 0.13 },
      { model: 'Pixel 4a', users: 19, anrUsers: 1, rate: null },
    ]);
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
    // Hangs are logs, so the traces aren't read
    const [request] = requests('duration');
    expect(request.query).toContain('FROM logs-*.otel-* |');
    expect(request.query).not.toContain('traces-');
  });

  it('runs every query with the filters at once', async () => {
    const { client, run } = setup();

    await run();

    expect(client.esql.query).toHaveBeenCalledTimes(4);
    client.esql.query.mock.calls.forEach(([request]) =>
      expect(request.params).toEqual([{ service_name: 'shop-mobile' }, { os_name: 'Android' }])
    );
  });
});
