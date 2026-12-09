/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getMobileFreezes } from './get_mobile_freezes';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = 40 * DAY;
const END = START + 3 * HOUR;

const setup = ({
  rows = [],
  buckets = [],
  indices = LOCAL_INDICES,
}: {
  rows?: Array<Record<string, unknown>>;
  buckets?: number[];
  indices?: typeof LOCAL_INDICES;
}) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  client.search.mockResolvedValue({
    aggregations: { buckets: { buckets: buckets.map((key) => ({ key, doc_count: 0 })) } },
  } as never);
  const run = () =>
    getMobileFreezes({
      esClient,
      indices,
      filters: { serviceName: 'shop-mobile', osName: 'Android', release: '2.0.0' },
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
    const { run } = setup({ buckets: [START, START + HOUR] });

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
    const { client, run } = setup({ rows: [{ bucket: bucket(START), kind: 'anr', freezes: 1 }] });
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

  it('reads the logs of the remote clusters too, and only the logs', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), kind: 'anr', freezes: 1 }],
      indices: resolveIndices(['eu-west']),
    });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain('FROM logs-*.otel-*, eu-west:logs-*.otel-* |');
    expect(request.query).not.toContain('traces-');
    expect(client.search.mock.calls[0][0]).toMatchObject({
      index: ['logs-*.otel-*,eu-west:logs-*.otel-*'],
    });
  });

  it('gives every bucket its ANRs and hangs, zero where there were none, and their totals', async () => {
    const { run } = setup({
      rows: [
        { bucket: bucket(START), kind: 'anr', freezes: 3 },
        { bucket: bucket(START), kind: 'hang', freezes: 2 },
        { bucket: bucket(START + 2 * HOUR), kind: 'hang', freezes: 1 },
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
    // The empty buckets come from a date histogram over the logs, in the same time zone
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: ['logs-*.otel-*'],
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
