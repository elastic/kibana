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
import { getMobileAppStarts } from './get_mobile_app_starts';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = 40 * DAY;
const END = START + 3 * HOUR;
/** The auto interval of the 3 hours. */
const BUCKET = 5 * MINUTE;

const setup = ({
  rows = [],
  end = END,
  timeZone = 'Europe/Madrid',
}: {
  rows?: Array<Record<string, unknown>>;
  end?: number;
  timeZone?: string;
}) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  const run = () =>
    getMobileAppStarts({
      esClient,
      filters: { serviceName: 'shop-mobile', osName: 'iOS', release: '2.0.0' },
      start: START,
      end,
      environment: 'production',
      timeZone,
    });
  return { client, run };
};

const bucket = (timestamp: number) => new Date(timestamp).toISOString();

const emptyPoint = (timestamp: number) => ({
  timestamp,
  cold: { avg: null, count: 0 },
  warm: { avg: null, count: 0 },
});

describe('getMobileAppStarts', () => {
  it('has no points without app starts, not even the empty buckets', async () => {
    const { run } = setup({});

    expect((await run()).points).toEqual([]);
  });

  it('gives every bucket its cold and warm average and count, a gap where there were none', async () => {
    const { client, run } = setup({
      rows: [
        {
          bucket: bucket(START),
          cold_start: 1800,
          cold_starts: 42,
          warm_start: 350,
          warm_starts: 7,
        },
        // Only cold starts in the bucket: ES|QL leaves the warm average null
        { bucket: bucket(START + 2 * BUCKET), cold_start: 2100, cold_starts: 3, warm_starts: 0 },
      ],
    });

    const { points } = await run();

    expect(points).toHaveLength(36);
    expect(points.slice(0, 3)).toEqual([
      {
        timestamp: START,
        cold: { avg: 1800, count: 42 },
        warm: { avg: 350, count: 7 },
      },
      emptyPoint(START + BUCKET),
      {
        timestamp: START + 2 * BUCKET,
        cold: { avg: 2100, count: 3 },
        warm: { avg: null, count: 0 },
      },
    ]);
    points
      .slice(3)
      .forEach((point, index) => expect(point).toEqual(emptyPoint(START + (index + 3) * BUCKET)));
    // The empty buckets are computed, not searched for
    expect(client.search).not.toHaveBeenCalled();
  });

  it('lines the empty buckets up with the time zone', async () => {
    const { run } = setup({
      rows: [{ bucket: bucket(START + 15 * MINUTE), cold_start: 1800, cold_starts: 1 }],
      // Hourly buckets, which start a quarter past in UTC
      end: START + 2 * DAY,
      timeZone: '+05:45',
    });

    const { points } = await run();

    expect(points).toHaveLength(49);
    expect(points[0]).toEqual(emptyPoint(START - 45 * MINUTE));
    expect(points[1]).toEqual(
      expect.objectContaining({ timestamp: START + 15 * MINUTE, cold: { avg: 1800, count: 1 } })
    );
    points.forEach(({ timestamp }) => expect(new Date(timestamp).getUTCMinutes()).toBe(15));
  });

  it('reads the app starts of the filters, in the time zone, over the range', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), cold_start: 1800, cold_starts: 1, warm_starts: 0 }],
    });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain('WHERE event_name == "elastic.app.start"');
    expect(request.query).toContain('TBUCKET(');
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'iOS' },
      { release: '2.0.0' },
    ]);
  });
});
