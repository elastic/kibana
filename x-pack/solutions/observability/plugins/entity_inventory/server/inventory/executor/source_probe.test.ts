/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { buildProbeQuery } from '../generator';
import { toEsqlRequestBody } from './esql_client';
import { probeSources, toSourceProbe } from './source_probe';
import type { ProbeResult } from './source_probe';

const FIELDS = ['host.name', 'os.type'];
const COLUMN_NAMES = ['_fork', '_index_mode', '@timestamp', ...FIELDS];
const DEFAULT_TYPES: Record<string, string> = {
  _fork: 'keyword',
  _index_mode: 'keyword',
  '@timestamp': 'date',
};

const fieldsOf = (...patterns: string[]) =>
  new Map(patterns.map((pattern): [string, string[]] => [pattern, FIELDS]));

const responseError = (statusCode: number, type: string, reason: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type, reason }, status: statusCode },
    headers: {},
    warnings: [],
    meta: {} as never,
  });

interface ProbeAnswer {
  /** The `_fork` and `_index_mode` of each row. */
  rows?: ReadonlyArray<readonly [string, string]>;
  /** Column types other than the defaults (`keyword`, `@timestamp` `date`). */
  types?: Record<string, string>;
  isPartial?: boolean;
}

// A probe answer with every kept column, in `KEEP` order.
const probeResponse = ({ rows = [], types = {}, isPartial = false }: ProbeAnswer = {}) => ({
  columns: COLUMN_NAMES.map((name) => ({
    name,
    type: types[name] ?? DEFAULT_TYPES[name] ?? 'keyword',
  })),
  values: rows.map(([fork, mode]) => [fork, mode, '2026-11-01T10:00:00.000Z', 'host-a', 'linux']),
  is_partial: isPartial,
});

const TIME_SERIES_ROW = ['fork1', 'time_series'] as const;
const STANDARD_ROW = ['fork2', 'standard'] as const;
const ALL_NULL = Object.fromEntries(COLUMN_NAMES.slice(2).map((name) => [name, 'null']));

const setup = (answer: (query: string) => Promise<Record<string, unknown>>) => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  // The mock's resolved type is the client's response, which lacks the execution metadata.
  client.esql.query.mockImplementation((({ query }: { query: string }) => answer(query)) as never);
  return client;
};

const patternOf = (query: string): string => {
  const match = /^FROM (\S+) METADATA _index_mode$/m.exec(query);
  if (!match) {
    throw new Error(`not a probe: ${query}`);
  }
  return match[1];
};

// What the probe decided, without the query and execution it carries.
const findingsOf = (result: ProbeResult | undefined) => {
  if (result === undefined) {
    throw new Error('no probe result');
  }
  const { query, execution, ...findings } = result;
  return findings;
};

const probeOnce = async (answer: () => Promise<Record<string, unknown>>) => {
  const client = setup(answer);
  return (await probeSources(client, fieldsOf('metrics-*'))).get('metrics-*');
};

describe('probeSources', () => {
  it.each([
    ['time series only', [TIME_SERIES_ROW], true, false],
    ['standard only', [STANDARD_ROW], false, true],
    ['logsdb only', [['fork2', 'logsdb']], false, true],
    ['both', [TIME_SERIES_ROW, STANDARD_ROW], true, true],
  ] as const)(
    'reads the rows of %s as the plans that can return rows',
    async (_label, rows, hasTimeSeries, hasNonTimeSeries) => {
      const result = await probeOnce(async () => probeResponse({ rows }));

      expect(findingsOf(result)).toEqual({
        failed: false,
        hasTimeSeries,
        hasNonTimeSeries,
        unmappedFields: [],
      });
    }
  );

  it('reads the index mode of a row, not its fork', async () => {
    const result = await probeOnce(async () => probeResponse({ rows: [['fork2', 'time_series']] }));

    expect(findingsOf(result)).toMatchObject({ hasTimeSeries: true, hasNonTimeSeries: false });
  });

  it('reads no rows with every column typed null, a pattern matching nothing readable, as no data', async () => {
    const result = await probeOnce(async () => probeResponse({ types: ALL_NULL }));

    expect(findingsOf(result)).toEqual({
      failed: false,
      hasTimeSeries: false,
      hasNonTimeSeries: false,
      unmappedFields: ['@timestamp', 'host.name', 'os.type'],
    });
  });

  it('reads no rows with mapped columns, only empty indices, as no data with every field mapped', async () => {
    const result = await probeOnce(async () => probeResponse());

    expect(findingsOf(result)).toEqual({
      failed: false,
      hasTimeSeries: false,
      hasNonTimeSeries: false,
      unmappedFields: [],
    });
  });

  it('gives no FROM plan to a standard row when @timestamp is typed null', async () => {
    const result = await probeOnce(async () =>
      probeResponse({ rows: [STANDARD_ROW], types: { '@timestamp': 'null' } })
    );

    expect(findingsOf(result)).toEqual({
      failed: false,
      hasTimeSeries: false,
      hasNonTimeSeries: false,
      unmappedFields: ['@timestamp'],
    });
  });

  it('gives a FROM plan to a standard row next to a time-series row once @timestamp is typed', async () => {
    const result = await probeOnce(async () =>
      probeResponse({ rows: [TIME_SERIES_ROW, STANDARD_ROW] })
    );

    expect(findingsOf(result)).toMatchObject({ hasTimeSeries: true, hasNonTimeSeries: true });
  });

  it('reports the kept fields typed null, in KEEP order', async () => {
    const result = await probeOnce(async () =>
      probeResponse({ rows: [TIME_SERIES_ROW], types: { 'os.type': 'null', 'host.name': 'null' } })
    );

    expect(findingsOf(result)).toEqual({
      failed: false,
      hasTimeSeries: true,
      hasNonTimeSeries: false,
      unmappedFields: ['host.name', 'os.type'],
    });
  });

  it.each(['unsupported', 'counter_long', 'date_nanos'])(
    'reads a column typed %s as mapped',
    async (type) => {
      const result = await probeOnce(async () =>
        probeResponse({
          rows: [TIME_SERIES_ROW, STANDARD_ROW],
          types: { '@timestamp': type === 'date_nanos' ? type : 'date', 'host.name': type },
        })
      );

      expect(findingsOf(result)).toEqual({
        failed: false,
        hasTimeSeries: true,
        hasNonTimeSeries: true,
        unmappedFields: [],
      });
    }
  );

  it.each([[[TIME_SERIES_ROW]], [[STANDARD_ROW]], [[]]])(
    'fails a partial response in which a half has no row (%j)',
    async (rows) => {
      const result = await probeOnce(async () => probeResponse({ rows, isPartial: true }));

      expect(findingsOf(result)).toEqual({
        failed: true,
        status: null,
        reason: expect.stringContaining('partial probe result'),
      });
      expect(result?.execution).toMatchObject({
        isPartial: true,
        stats: { rowCount: rows.length },
      });
    }
  );

  it('decides a partial response in which both halves have a row', async () => {
    const result = await probeOnce(async () =>
      probeResponse({ rows: [TIME_SERIES_ROW, STANDARD_ROW], isPartial: true })
    );

    expect(findingsOf(result)).toEqual({
      failed: false,
      hasTimeSeries: true,
      hasNonTimeSeries: true,
      unmappedFields: [],
    });
  });

  it.each([
    [400, 'verification_exception', 'Found 1 problem\nline 2:6: Unknown index [logs-app]'],
    [404, 'index_not_found_exception', 'no such index [logs-missing]'],
    [403, 'security_exception', 'action [indices:data/read/esql] is unauthorized'],
    [500, 'search_phase_execution_exception', 'all shards failed'],
    [429, 'es_rejected_execution_exception', 'rejected execution'],
  ])('reports a %s %s as a failure with its status and reason', async (status, type, reason) => {
    const result = await probeOnce(async () => {
      throw responseError(status, type, reason);
    });

    expect(result).toEqual({
      failed: true,
      status,
      reason: `${type}: ${reason}`,
      query: buildProbeQuery('metrics-*', FIELDS),
      execution: { stats: null, isPartial: null },
    });
  });

  it('reports an error without an Elasticsearch response as a failure with no status', async () => {
    const result = await probeOnce(async () => {
      throw new Error('connection reset');
    });

    expect(findingsOf(result)).toEqual({
      failed: true,
      status: null,
      reason: 'connection reset',
    });
  });

  it('sends no probe when a later pattern is unsafe', async () => {
    const client = setup(async () => probeResponse());

    await expect(probeSources(client, fieldsOf('metrics-*', 'metrics-*,logs-*'))).rejects.toThrow(
      '"metrics-*,logs-*"'
    );
    expect(client.esql.query).not.toHaveBeenCalled();
  });

  it('sends the probe query of each pattern with its fields, once per pattern', async () => {
    const client = setup(async () => probeResponse());

    await probeSources(
      client,
      new Map([
        ['metrics-*', FIELDS],
        ['logs-*', ['host.name']],
      ])
    );

    expect(client.esql.query.mock.calls.map(([body]) => body)).toEqual([
      toEsqlRequestBody(buildProbeQuery('metrics-*', FIELDS)),
      toEsqlRequestBody(buildProbeQuery('logs-*', ['host.name'])),
    ]);
  });

  it('keys results per pattern, with the query it sent, when one fails and another succeeds', async () => {
    const client = setup(async (query) => {
      if (patternOf(query) === 'logs-*') {
        throw responseError(503, 'unavailable_shards_exception', 'no shard available');
      }
      return probeResponse({ rows: [TIME_SERIES_ROW] });
    });

    const results = await probeSources(client, fieldsOf('metrics-*', 'logs-*'));

    expect([...results.keys()]).toEqual(['metrics-*', 'logs-*']);
    expect(findingsOf(results.get('metrics-*'))).toMatchObject({ failed: false });
    expect(findingsOf(results.get('logs-*'))).toEqual({
      failed: true,
      status: 503,
      reason: 'unavailable_shards_exception: no shard available',
    });
    const sent = client.esql.query.mock.calls.map(([body]) => body);
    expect([...results.values()].map(({ query }) => toEsqlRequestBody(query))).toEqual(sent);
  });

  it('keeps the stats and partial flag of each probe that answered', async () => {
    const client = setup(async (query) => {
      if (patternOf(query) === 'logs-*') {
        throw responseError(503, 'unavailable_shards_exception', 'no shard available');
      }
      return { ...probeResponse({ rows: [TIME_SERIES_ROW, STANDARD_ROW] }), took: 7 };
    });

    const results = await probeSources(client, fieldsOf('metrics-*', 'logs-*'));

    expect(results.get('metrics-*')?.execution).toMatchObject({
      stats: { took: 7, rowCount: 2 },
      isPartial: false,
    });
    expect(results.get('logs-*')?.execution).toEqual({ stats: null, isPartial: null });
  });

  it('passes the abort signal to every probe', async () => {
    const client = setup(async () => probeResponse());
    const { signal } = new AbortController();

    await probeSources(client, fieldsOf('metrics-*', 'logs-*'), { signal });

    expect(client.esql.query.mock.calls.map(([, options]) => options)).toEqual([
      { signal },
      { signal },
    ]);
  });
});

describe('toSourceProbe', () => {
  const query = buildProbeQuery('metrics-*', []);
  const execution = { stats: null, isPartial: null };

  it('passes on the plans a successful probe allows', () => {
    expect(
      toSourceProbe({
        failed: false,
        hasTimeSeries: true,
        hasNonTimeSeries: false,
        unmappedFields: [],
        query,
        execution,
      })
    ).toEqual({ hasTimeSeries: true, hasNonTimeSeries: false });
  });

  it('allows no plan for a failed or missing probe', () => {
    expect(toSourceProbe({ failed: true, status: 500, reason: 'x', query, execution })).toEqual({
      hasTimeSeries: false,
      hasNonTimeSeries: false,
    });
    expect(toSourceProbe(undefined)).toEqual({ hasTimeSeries: false, hasNonTimeSeries: false });
  });
});
