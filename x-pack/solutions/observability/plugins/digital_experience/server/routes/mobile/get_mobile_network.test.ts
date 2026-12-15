/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import { OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { timeFilter } from '../../lib/esql';
import { getMobileNetwork } from './get_mobile_network';

const TRACES_INDICES = [OTEL_TRACES_INDEX, `eu-west:${OTEL_TRACES_INDEX}`];

const START = Date.parse('2026-01-01T00:00:00.000Z');
const END = Date.parse('2026-01-02T00:00:00.000Z');
const TRACE_ID = 'a'.repeat(32);
const FILTERS: MobilePanelFilters = {
  serviceName: 'shop-mobile',
  filters: {
    os: [{ value: 'Android', exclude: false }],
    release: [{ value: '2.0.0', exclude: false }],
    country: [{ value: 'ES', exclude: true }],
  },
};

const row = (overrides: Record<string, unknown> = {}) => ({
  method: 'GET',
  host: 'api.shop.test',
  endpoint: '/orders/{id}',
  count: 10,
  with_outcome: 10,
  p95: 300,
  average: 120,
  time_spent: 1200,
  client_errors: 0,
  server_errors: 0,
  network_failures: 0,
  slowest_sample: null,
  slowest_duration_ms: null,
  slowest_failed_sample: null,
  slowest_failed_duration_ms: null,
  ...overrides,
});

type Rows = Array<Record<string, unknown>>;

const setup = (rows: Rows, connectionRows: Rows = [], filters: MobilePanelFilters = FILTERS) => {
  const { client, esClient } = createTracedEsClientMock();
  const logger = loggingSystemMock.createLogger();
  client.esql.query.mockImplementation((async ({ query }: { query: string }) =>
    esqlResponse(query.includes('BY connection_type, carrier') ? connectionRows : rows)) as never);
  client.search.mockResolvedValue({
    aggregations: {
      traces: { buckets: [{ key: TRACE_ID, doc_count: 4, transactions: { doc_count: 1 } }] },
    },
  } as never);
  const run = (options: { kuery?: string; timeZone?: string } = {}) =>
    getMobileNetwork({
      esClient,
      logger,
      getBackendIndices: async () => 'traces-apm*,traces-*.otel-*',
      indices: TRACES_INDICES,
      filters,
      start: START,
      end: END,
      environment: 'production',
      ...options,
    });
  return { client, run };
};

const backendSearchOf = (client: ReturnType<typeof createTracedEsClientMock>['client']) =>
  client.search.mock.calls[0]?.[0];

describe('getMobileNetwork', () => {
  it('reads the range as the request filter, with every page filter and the environment in the query', async () => {
    const { client, run } = setup([]);

    await run();

    expect(client.esql.query).toHaveBeenCalledTimes(2);
    client.esql.query.mock.calls.forEach(([request]) => {
      expect(request.filter).toEqual(timeFilter(START, END, undefined));
      expect(request.query).toContain('BY trace_id = trace_id, span_id = span_id');
      expect(JSON.stringify(request.params)).toContain('shop-mobile');
      expect(request.query).toContain('`resource.attributes.os.name` IN ("Android")');
      expect(request.query).toContain('`service.version` IN ("2.0.0")');
      expect(request.query).toContain('IN ("ES")');
      expect(request.query).toContain('`service.environment` == "production"');
    });
  });

  it("reads the space's remote clusters' traces in every query", async () => {
    const { client, run } = setup([]);

    await run();

    client.esql.query.mock.calls.forEach(([{ query }]) => {
      expect(query).toContain(`FROM ${OTEL_TRACES_INDEX}, eu-west:${OTEL_TRACES_INDEX}`);
    });
  });

  it('reads the connections with the same filter, in the same route (E11)', async () => {
    const { client, run } = setup(
      [],
      [
        { connection_type: 'wifi', count: 30, p95: 90, failure_rate: 0 },
        { connection_type: 'cellular', carrier: 'Orange', count: 20, p95: 400, failure_rate: 0.1 },
        {
          connection_type: 'cellular',
          carrier: 'Vodafone',
          count: 10,
          p95: 500,
          failure_rate: 0.2,
        },
      ]
    );

    const { connections } = await run();

    const connectionsRequest = client.esql.query.mock.calls
      .map(([request]) => request)
      .find(({ query }) => query.includes('BY connection_type, carrier'));
    expect(connectionsRequest?.filter).toEqual(timeFilter(START, END, undefined));
    expect(connections).toEqual([
      { connectionType: 'wifi', carrier: null, count: 30, p95Ms: 90, failureRate: 0 },
      { connectionType: 'cellular', carrier: 'Orange', count: 20, p95Ms: 400, failureRate: 0.1 },
      { connectionType: 'cellular', carrier: 'Vodafone', count: 10, p95Ms: 500, failureRate: 0.2 },
    ]);
  });

  it('reads a connection row whose null columns ES|QL dropped', async () => {
    const { run } = setup([], [{ count: 4 }]);

    expect((await run()).connections).toEqual([
      { connectionType: null, carrier: null, count: 4, p95Ms: null, failureRate: null },
    ]);
  });

  it('keeps the endpoint of requests without a URL as null', async () => {
    const { run } = setup([{ method: 'GET', count: 2 }]);

    expect((await run()).endpoints[0].endpoint).toBeNull();
  });

  it('reads a row whose null columns ES|QL dropped', async () => {
    const { run } = setup([{ method: 'GET', endpoint: '/a', count: 2 }]);

    const [endpoint] = (await run()).endpoints;

    expect(endpoint).toMatchObject({
      host: null,
      withOutcome: 0,
      p95Ms: null,
      failureRate: null,
      slowestRequest: null,
      slowestFailedRequest: null,
    });
  });

  it('shows the share of each failure class and the failure rate over the known outcomes (E6)', async () => {
    const { run } = setup([
      row({ count: 10, with_outcome: 10, client_errors: 1, server_errors: 1, network_failures: 1 }),
    ]);

    const { endpoints } = await run();

    expect(endpoints[0]).toMatchObject({
      clientErrors: 1,
      serverErrors: 1,
      networkFailures: 1,
      failureRate: 0.3,
    });
    expect(endpoints[0].clientErrors / endpoints[0].count).toBe(0.1);
  });

  it('keeps the time spent per endpoint, so the busy one ranks first by it (E7)', async () => {
    const { run } = setup([
      row({ endpoint: '/a', count: 1000, p95: 150, average: 100, time_spent: 100_000 }),
      row({ endpoint: '/b', count: 10, p95: 2500, average: 2000, time_spent: 20_000 }),
    ]);

    const { endpoints } = await run();

    const bySpent = [...endpoints].sort((a, b) => (b.timeSpentMs ?? 0) - (a.timeSpentMs ?? 0));
    const byP95 = [...endpoints].sort((a, b) => (b.p95Ms ?? 0) - (a.p95Ms ?? 0));
    expect(bySpent.map(({ endpoint, timeSpentMs }) => [endpoint, timeSpentMs])).toEqual([
      ['/a', 100_000],
      ['/b', 20_000],
    ]);
    expect(byP95[0].endpoint).toBe('/b');
  });

  it('has no p95, average, time spent or failure rate where the row has none', async () => {
    const { run } = setup([
      row({ count: 3, with_outcome: 0, p95: null, average: null, time_spent: null }),
    ]);

    const [endpoint] = (await run()).endpoints;

    expect(endpoint).toMatchObject({
      p95Ms: null,
      avgMs: null,
      failureRate: null,
      timeSpentMs: null,
    });
  });

  it('counts requests without a known outcome as requests, not in the rate', async () => {
    const { run } = setup([row({ count: 10, with_outcome: 4, server_errors: 2 })]);

    const [endpoint] = (await run()).endpoints;

    expect(endpoint.count).toBeGreaterThan(endpoint.withOutcome);
    expect(endpoint.failureRate).toBe(0.5);
  });

  it('gives the sample requests their backend span counts, leaving out the app itself', async () => {
    const { client, run } = setup([
      row({
        slowest_sample: `2026-01-01T10:00:00.000Z ${TRACE_ID}`,
        slowest_duration_ms: 900,
      }),
    ]);

    const [endpoint] = (await run()).endpoints;

    expect(endpoint.slowestRequest).toEqual({
      traceId: TRACE_ID,
      startTime: '2026-01-01T10:00:00.000Z',
      durationMs: 900,
      backendSpanCount: 4,
      openableInApm: true,
      traceIndices: null,
    });
    expect(endpoint.slowestFailedRequest).toBeNull();
    const search = backendSearchOf(client);
    expect(JSON.stringify(search?.query?.bool?.must_not)).toContain('"service.name":"shop-mobile"');
    expect(search?.query?.bool?.must_not).not.toContainEqual({
      term: { 'service.name': 'shop-mobile' },
    });
  });

  it("runs the tab's KQL query as ES|QL `KQL()` in the user's time zone, in every read", async () => {
    const { client, run } = setup([]);

    await run({
      kuery: 'attributes.server.address : "api.example.com"',
      timeZone: 'Europe/Madrid',
    });

    expect(client.esql.query).toHaveBeenCalledTimes(2);
    client.esql.query.mock.calls.forEach(([request]) => {
      expect(request.filter).toEqual(timeFilter(START, END, undefined));
      expect(request.query).toContain(
        '| WHERE KQL("attributes.server.address : \\"api.example.com\\"")'
      );
      expect(request.time_zone).toBe('Europe/Madrid');
    });
  });

  it("looks for a remote cluster's sample trace in that cluster", async () => {
    const { client, run } = setup([
      row({
        slowest_sample: `2026-01-01T10:00:00.000Z ${TRACE_ID} eu-west`,
        slowest_duration_ms: 900,
      }),
    ]);

    const [endpoint] = (await run()).endpoints;

    expect(endpoint.slowestRequest).toMatchObject({ cluster: 'eu-west', backendSpanCount: 4 });
    const search = backendSearchOf(client);
    expect(search).toMatchObject({ index: 'eu-west:traces-apm*,eu-west:traces-*.otel-*' });
  });
});
