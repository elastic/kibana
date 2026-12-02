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

const setup = (rows: Array<Record<string, unknown>> = [], days = 3) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  const run = () =>
    getMobileFreezeRates({
      esClient,
      filters: { serviceName: 'shop-mobile', osName: 'Android' },
      start: START,
      end: START + days * DAY,
      environment: 'production',
      timeZone: 'Europe/Madrid',
    });
  return { client, run };
};

const day = (index: number) => new Date(START + index * DAY).toISOString();

describe('getMobileFreezeRates', () => {
  it('has no ANR rate without users', async () => {
    const { run } = setup();

    expect(await run()).toEqual({
      anr: {
        isDaily: true,
        histogram: { interval: { value: 1, unit: 'd' }, start: START, end: START + 3 * DAY },
        points: [],
        rate: null,
      },
    });
  });

  it("averages the daily ANR rates, as Google Play's, skipping days without users", async () => {
    const { client, run } = setup([
      { bucket: day(0), users: 1000, anr_users: 2 },
      { bucket: day(1), users: 500, anr_users: 4 },
      { bucket: day(2), users: 0, anr_users: 0 },
    ]);

    const { anr } = await run();

    expect(anr.points).toEqual([
      { timestamp: START, users: 1000, anrUsers: 2, rate: 0.002 },
      { timestamp: START + DAY, users: 500, anrUsers: 4, rate: 0.008 },
    ]);
    expect(anr.rate).toBeCloseTo(0.005);
    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain('BY bucket = BUCKET(@timestamp, 1 day)');
    // The days start at midnight where the user is
    expect(request.time_zone).toBe('Europe/Madrid');
  });

  it('gives a range under 2 days one ANR rate, without points', async () => {
    const { client, run } = setup([{ users: 400, anr_users: 2 }], 1);

    const { anr } = await run();

    expect(anr).toEqual(expect.objectContaining({ isDaily: false, points: [], rate: 0.005 }));
    expect(client.esql.query.mock.calls[0][0].query).not.toContain('BUCKET(');
  });

  it('clamps an ANR rate the COUNT_DISTINCT estimates put above 1', async () => {
    const { run } = setup([{ bucket: day(0), users: 3000, anr_users: 3005 }]);

    const { anr } = await run();

    expect(anr.points[0].rate).toBe(1);
    expect(anr.rate).toBe(1);
  });

  it('reads the logs and traces of the filters, within the range and environment', async () => {
    const { client, run } = setup();

    await run();

    const [[request]] = client.esql.query.mock.calls;
    // Every Android user counts, not only those with a log
    expect(request.query).toContain('FROM traces-*.otel-*, logs-*.otel-* |');
    expect(request.params).toEqual([{ service_name: 'shop-mobile' }, { os_name: 'Android' }]);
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
