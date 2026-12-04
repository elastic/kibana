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
import { mobileTimeFilter } from '../../lib/esql';
import { getMobileCrashRate } from './get_mobile_crash_rate';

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
    getMobileCrashRate({
      esClient,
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

describe('getMobileCrashRate', () => {
  it('returns no points without sessions, not even the empty buckets', async () => {
    const { run } = setup({
      rows: [{ bucket: bucket(START), sessions: 0, crashed_sessions: 0 }],
      buckets: [START, START + HOUR],
    });

    expect((await run()).points).toEqual([]);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('search timed out'))],
    ['never answers', () => new Promise(() => {})],
  ])('answers without sessions when the buckets search %s', async (_, search) => {
    const { client, run } = setup({});
    client.search.mockImplementation(search as never);

    await expect(run()).resolves.toMatchObject({ points: [] });
  });

  it('fails when the buckets search fails and there are sessions to fill', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), sessions: 10, crashed_sessions: 1 }],
    });
    client.search.mockRejectedValue(new Error('search timed out'));

    await expect(run()).rejects.toThrow('search timed out');
  });

  it("searches the buckets at once with the crash rate, without waiting for the crash rate's query", async () => {
    const { client, run } = setup({});
    client.esql.query.mockReturnValue(new Promise(() => {}) as never);

    void run();
    await new Promise(setImmediate);

    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it('computes the crash rate from 10 sessions up and leaves quieter or empty buckets null', async () => {
    const { run } = setup({
      rows: [
        { bucket: bucket(START), sessions: 200, crashed_sessions: 1 },
        { bucket: bucket(START + HOUR), sessions: 9, crashed_sessions: 3 },
        { bucket: bucket(START + 2 * HOUR), sessions: 10, crashed_sessions: 0 },
      ],
      buckets: [START, START + HOUR, START + 2 * HOUR, START + 3 * HOUR],
    });

    const { points } = await run();

    expect(points).toEqual([
      { timestamp: START, sessions: 200, crashedSessions: 1, crashRate: 0.005 },
      { timestamp: START + HOUR, sessions: 9, crashedSessions: 3, crashRate: null },
      { timestamp: START + 2 * HOUR, sessions: 10, crashedSessions: 0, crashRate: 0 },
      { timestamp: START + 3 * HOUR, sessions: 0, crashedSessions: 0, crashRate: null },
    ]);
  });

  it('queries both OTel streams with the delayed-crash window and requested time zone', async () => {
    const { client, run } = setup({
      rows: [{ bucket: bucket(START), sessions: 4, crashed_sessions: 1 }],
    });

    await run();

    const [[request]] = client.esql.query.mock.calls;
    expect(request.query).toContain('FROM traces-*.otel-*, logs-*.otel-*');
    expect(request.query).not.toContain('session.start');
    expect(request.time_zone).toBe('Europe/Madrid');
    expect(request.filter).toEqual(mobileTimeFilter(START, END, 'production'));
    expect(request.params).toEqual([
      { service_name: 'shop-mobile' },
      { range_start: new Date(START).toISOString() },
      { range_end: new Date(END).toISOString() },
    ]);
    expect(request.query).toContain('`resource.attributes.os.name` IN ("iOS")');
    expect(request.query).toContain(
      '| DROP is_crash, crash_release, crash_os_version | WHERE `service.version` IN ("2.0.0")'
    );
  });
});
