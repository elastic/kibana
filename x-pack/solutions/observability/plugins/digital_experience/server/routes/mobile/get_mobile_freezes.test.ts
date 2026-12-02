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
import { getMobileFreezes } from './get_mobile_freezes';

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
    getMobileFreezes({
      esClient,
      filters: { serviceName: 'shop-mobile', osName: 'Android', release: '2.0.0' },
      start: START,
      end,
      environment: 'production',
      timeZone,
    });
  return { client, run };
};

const bucket = (timestamp: number) => new Date(timestamp).toISOString();

describe('getMobileFreezes', () => {
  it('has no points and no freezes without any, not even the empty buckets', async () => {
    const { run } = setup({});

    const { points, totals } = await run();

    expect(points).toEqual([]);
    expect(totals).toEqual({ anr: 0, hang: 0 });
  });

  it('gives every bucket its ANRs and hangs, zero where there were none, and their totals', async () => {
    const { client, run } = setup({
      rows: [
        { bucket: bucket(START), kind: 'anr', freezes: 3 },
        { bucket: bucket(START), kind: 'hang', freezes: 2 },
        { bucket: bucket(START + 2 * BUCKET), kind: 'hang', freezes: 1 },
      ],
    });

    const { points, totals } = await run();

    expect(points).toHaveLength(36);
    expect(points.slice(0, 3)).toEqual([
      { timestamp: START, anr: 3, hang: 2 },
      { timestamp: START + BUCKET, anr: 0, hang: 0 },
      { timestamp: START + 2 * BUCKET, anr: 0, hang: 1 },
    ]);
    points
      .slice(3)
      .forEach((point, index) =>
        expect(point).toEqual({ timestamp: START + (index + 3) * BUCKET, anr: 0, hang: 0 })
      );
    expect(totals).toEqual({ anr: 3, hang: 3 });
    // The empty buckets are computed, not searched for
    expect(client.search).not.toHaveBeenCalled();
  });

  it('lines the empty buckets up with the time zone', async () => {
    const { run } = setup({
      rows: [{ bucket: bucket(START + 15 * MINUTE), kind: 'anr', freezes: 1 }],
      // Hourly buckets, which start a quarter past in UTC
      end: START + 2 * DAY,
      timeZone: '+05:45',
    });

    const { points } = await run();

    expect(points).toHaveLength(49);
    expect(points.slice(0, 2)).toEqual([
      { timestamp: START - 45 * MINUTE, anr: 0, hang: 0 },
      { timestamp: START + 15 * MINUTE, anr: 1, hang: 0 },
    ]);
    points.forEach(({ timestamp }) => expect(new Date(timestamp).getUTCMinutes()).toBe(15));
  });

  it('reads the freezes of the filters from the logs, in the time zone, over the range', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), kind: 'anr', freezes: 1 }],
    });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    // Freezes are logs, so the traces aren't read
    expect(request.query).toContain('FROM logs-*.otel-* |');
    expect(request.query).not.toContain('traces-');
    expect(request.query).toContain('WHERE kind IN ("anr", "hang")');
    // Only the logs with a kind reach ES|QL, still within the range and environment
    expect(request.filter).toEqual({
      bool: {
        filter: [
          expect.objectContaining({ bool: expect.anything() }),
          { exists: { field: 'attributes.elastic.error.kind' } },
        ],
      },
    });
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'Android' },
      { release: '2.0.0' },
    ]);
  });
});
