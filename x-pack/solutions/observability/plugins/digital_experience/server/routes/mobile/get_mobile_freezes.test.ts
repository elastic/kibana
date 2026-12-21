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
import { getMobileFreezes } from './get_mobile_freezes';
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
    getMobileFreezes({
      esClient,
      indices: LOCAL_INDICES,
      filters: {
        serviceName: 'shop-mobile',
        filters: {
          os: [{ value: 'Android', exclude: false }],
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

describe('getMobileFreezes', () => {
  it('has no points and no freezes without any, not even the empty buckets', async () => {
    const { run } = setup({
      rows: [{ bucket: bucket(START), anrs: 0, hangs: 0 }],
      buckets: [START, START + HOUR],
    });

    const { points, totals } = await run();

    expect(points).toEqual([]);
    expect(totals).toEqual({ anr: 0, hang: 0 });
  });

  it.each([
    ['fails', () => Promise.reject(new Error('search timed out'))],
    ['never answers', () => new Promise(() => {})],
  ])('answers without freezes when the buckets search %s', async (_, search) => {
    const { client, run } = setup({});
    client.search.mockImplementation(search as never);

    await expect(run()).resolves.toMatchObject({ points: [], totals: { anr: 0, hang: 0 } });
  });

  it('fails when the buckets search fails and there are freezes to fill', async () => {
    const { client, run } = setup({ rows: [{ bucket: bucket(START), anrs: 1, hangs: 0 }] });
    client.search.mockRejectedValue(new Error('search timed out'));

    await expect(run()).rejects.toThrow('search timed out');
  });

  it("searches the buckets at once with the freezes, without waiting for the freezes' query", async () => {
    const { client, run } = setup({});
    client.esql.query.mockReturnValue(new Promise(() => {}) as never);

    void run();
    await new Promise(setImmediate);

    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it('builds the points from the rows of the summaries: every bucket, zero where there were none, and the totals', async () => {
    const { run } = setup({
      rows: [
        { bucket: bucket(START), anrs: 3, hangs: 2 },
        { bucket: bucket(START + HOUR), anrs: 0, hangs: 0 },
        { bucket: bucket(START + 2 * HOUR), hangs: 1 },
      ],
      buckets: [START, START + HOUR, START + 2 * HOUR],
    });

    const { points, totals } = await run();

    expect(points).toEqual([
      { timestamp: START, anr: 3, hang: 2 },
      { timestamp: START + HOUR, anr: 0, hang: 0 },
      { timestamp: START + 2 * HOUR, anr: 0, hang: 1 },
    ]);
    expect(totals).toEqual({ anr: 3, hang: 3 });
  });

  it('reads the session summaries by start time, with the requested time zone and filters', async () => {
    const { client, run } = setup({ rows: [{ bucket: bucket(START), anrs: 1, hangs: 0 }] });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toMatch(
      new RegExp(`^SET unmapped_fields = "nullify"; FROM ${MOBILE_SESSIONS_READ_PATTERN}\\b`)
    );
    expect(request.query).toContain('anrs = SUM(anr_count), hangs = SUM(hang_count)');
    expect(request.query).toContain('TBUCKET(');
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.filter).toEqual(
      mobileSummariesScopeQuery({
        serviceName: 'shop-mobile',
        filters: {
          os: [{ value: 'Android', exclude: false }],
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
