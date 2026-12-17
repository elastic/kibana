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
import { MOBILE_SESSIONS_READ_PATTERN } from '../../../common/sessions';
import { mobileSummariesScopeQuery } from '../../lib/mobile/summary_queries';
import { getMobileAppStarts } from './get_mobile_app_starts';
import { LOCAL_INDICES } from '../../../common/indices';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = 40 * DAY;
const END = START + 3 * HOUR;

const setup = ({
  rows = [],
  buckets = [],
}: {
  rows?: Array<Record<string, unknown>>;
  buckets?: number[];
}) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  client.search.mockResolvedValue({
    aggregations: { buckets: { buckets: buckets.map((key) => ({ key, doc_count: 0 })) } },
  } as never);
  const run = () =>
    getMobileAppStarts({
      esClient,
      indices: LOCAL_INDICES,
      filters: {
        serviceName: 'shop-mobile',
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '2.0.0', exclude: false }],
        },
      },
      start: START,
      end: END,
      environment: 'production',
      timeZone: 'Europe/Madrid',
    });
  return { client, run };
};

const bucket = (timestamp: number) => new Date(timestamp).toISOString();

describe('getMobileAppStarts', () => {
  it('has no points without app starts, and answers without the empty buckets', async () => {
    const { run } = setup({
      rows: [{ bucket: bucket(START), cold_starts: 0, warm_starts: 0 }],
      buckets: [START, START + HOUR],
    });

    expect((await run()).points).toEqual([]);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('search timed out'))],
    ['never answers', () => new Promise(() => {})],
  ])('answers without app starts when the buckets search %s', async (_, search) => {
    const { client, run } = setup({});
    client.search.mockImplementation(search as never);

    await expect(run()).resolves.toMatchObject({ points: [] });
  });

  it('fails when the buckets search fails and there are starts to fill', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), cold_start: 1800, cold_starts: 1, warm_starts: 0 }],
    });
    client.search.mockRejectedValue(new Error('search timed out'));

    await expect(run()).rejects.toThrow('search timed out');
  });

  it("searches the buckets at once with the starts, without waiting for the starts' query", async () => {
    const { client, run } = setup({});
    client.esql.query.mockReturnValue(new Promise(() => {}) as never);

    void run();
    await new Promise(setImmediate);

    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it('builds the points from the rows of the summaries: every bucket, a gap where there were none', async () => {
    const { run } = setup({
      rows: [
        {
          bucket: bucket(START),
          cold_start: 1800,
          cold_starts: 42,
          warm_start: 350,
          warm_starts: 7,
        },
        // Only cold starts in the bucket: ES|QL leaves the warm average null
        { bucket: bucket(START + 2 * HOUR), cold_start: 2100, cold_starts: 3, warm_starts: 0 },
      ],
      buckets: [START, START + HOUR, START + 2 * HOUR],
    });

    const { points } = await run();

    expect(points).toEqual([
      { timestamp: START, cold: { avg: 1800, count: 42 }, warm: { avg: 350, count: 7 } },
      {
        timestamp: START + HOUR,
        cold: { avg: null, count: 0 },
        warm: { avg: null, count: 0 },
      },
      { timestamp: START + 2 * HOUR, cold: { avg: 2100, count: 3 }, warm: { avg: null, count: 0 } },
    ]);
  });

  it('reads the session summaries by start time, with the requested time zone and filters', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), cold_start: 1800, cold_starts: 1, warm_starts: 0 }],
    });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toMatch(
      new RegExp(`^SET unmapped_fields = "nullify"; FROM ${MOBILE_SESSIONS_READ_PATTERN}\\b`)
    );
    expect(request.query).toContain('SUM(app_start.cold.sum_ms)');
    expect(request.query).toContain('/ SUM(app_start.cold.count)');
    expect(request.query).toContain('cold_starts = SUM(app_start.cold.count)');
    expect(request.query).toContain('TBUCKET(');
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.filter).toEqual(
      mobileSummariesScopeQuery({
        serviceName: 'shop-mobile',
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '2.0.0', exclude: false }],
        },
        environment: 'production',
        start: START,
        end: END,
        overlap: false,
      })
    );
    // The empty buckets come from a date histogram over the summaries, in the same time zone
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: [MOBILE_SESSIONS_READ_PATTERN],
        aggs: {
          buckets: {
            date_histogram: expect.objectContaining({ time_zone: 'Europe/Madrid' }),
          },
        },
      }),
      expect.anything()
    );
  });
});
