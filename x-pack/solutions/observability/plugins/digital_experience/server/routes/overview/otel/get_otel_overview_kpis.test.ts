/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getOtelOverviewKpis, getOtelPeriodKpis } from './get_otel_overview_kpis';

const HOUR = 60 * 60 * 1000;

/** The load time and the latency, which sampling doesn't skew. */
const CURRENT_ROW = { load_time: 1800, load_time_samples: 100, request_duration: 250_000_000 };
const PREVIOUS_ROW = { load_time: 2000, load_time_samples: 90, request_duration: 200_000_000 };

/** The counts of the sessions recorded in full, one row per session rate. */
const CURRENT_COUNTS = {
  session_rate: 1,
  page_loads: 120,
  js_errors: 6,
  http_requests: 50,
  failed_http_requests: 5,
  sessions: 40,
  sessions_with_errors: 4,
};

const PREVIOUS_COUNTS = {
  session_rate: 1,
  page_loads: 100,
  js_errors: 3,
  http_requests: 40,
  failed_http_requests: 2,
  sessions: 32,
  sessions_with_errors: 2,
};

interface EsqlRequest {
  query: string;
  filter: unknown;
}

/**
 * Answers each of the route's four queries (the load time and the counts per session rate, over
 * the current and the previous period) with its own rows, whatever the order they run in.
 */
const mockKpis = (
  client: ReturnType<typeof createTracedEsClientMock>['client'],
  rows: {
    current?: Record<string, unknown>[];
    previous?: Record<string, unknown>[];
    currentCounts?: Record<string, unknown>[];
    previousCounts?: Record<string, unknown>[];
  }
) => {
  client.esql.query.mockImplementation(((request: EsqlRequest) => {
    const isCounts = request.query.includes('BY session_rate');
    const isPrevious = JSON.stringify(request.filter).includes(`"gte":${HOUR}`);
    const answers = isCounts
      ? { current: rows.currentCounts, previous: rows.previousCounts }
      : { current: rows.current, previous: rows.previous };
    const answer = isPrevious ? answers.previous : answers.current;
    return Promise.resolve(esqlResponse(answer ?? []));
  }) as never);
};

describe('getOtelOverviewKpis', () => {
  it('compares each KPI with the period of equal length before', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
    });

    expect(kpis.percentile).toBe(75);
    expect(kpis.sessions).toEqual({ value: 40, previous: 32, delta: 8 });
    expect(kpis.errorFreeSessions.value).toBeCloseTo(0.9);
    expect(kpis.errorFreeSessions.previous).toBeCloseTo(0.9375);
    expect(kpis.pageLoads).toEqual({ value: 120, previous: 100, delta: 20 });
    expect(kpis.loadTime).toEqual({ value: 1800, previous: 2000, delta: -200 });
    expect(kpis.jsErrors).toEqual({ value: 6, previous: 3, delta: 3 });
    expect(kpis.failedHttpRequests.value).toBeCloseTo(0.1);
    expect(kpis.failedHttpRequests.previous).toBeCloseTo(0.05);
    // Span durations are in nanoseconds.
    expect(kpis.requestLatency).toEqual({ value: 250, previous: 200, delta: 50 });
    expect(kpis.counts).toEqual({
      sessionsWithErrors: 4,
      loadTimeSamples: 100,
      httpRequests: 50,
      failedHttpRequests: 5,
    });
  });

  it('returns the Discover query of each tile, with the environment, filters and KQL query', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    const { discover } = await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      environment: 'production',
      filters: { browser: [{ value: 'Firefox', exclude: false }] },
      kueryText: 'user.id : "42"',
    });

    expect(Object.keys(discover).sort()).toEqual([
      'errorFreeSessions',
      'failedHttpRequests',
      'jsErrors',
      'loadTime',
      'pageLoads',
      'requestLatency',
      'sessions',
    ]);
    expect(discover.pageLoads).toContain('service.name == "storefront-web"');
    expect(discover.pageLoads).toContain('service.environment == "production"');
    expect(discover.pageLoads).toContain('Firefox');
    expect(discover.pageLoads).toContain('KQL(');
  });

  it('counts every session each sampled one stands for, and leaves the load time as it is', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, {
      current: [CURRENT_ROW],
      currentCounts: [
        // 10% of the sessions recorded: 4 sessions and 12 page loads stand for 10 times as many.
        {
          ...CURRENT_COUNTS,
          session_rate: 0.1,
          page_loads: 12,
          js_errors: 1,
          sessions: 4,
          sessions_with_errors: 1,
          http_requests: 5,
          failed_http_requests: 1,
        },
        // The sessions of a release that records half of them.
        {
          ...CURRENT_COUNTS,
          session_rate: 0.5,
          page_loads: 10,
          js_errors: 2,
          sessions: 3,
          sessions_with_errors: 1,
          http_requests: 4,
          failed_http_requests: 0,
        },
        // And those of an SDK that reports no rate, recorded in full.
        {
          ...CURRENT_COUNTS,
          session_rate: 1,
          page_loads: 5,
          js_errors: 0,
          sessions: 2,
          sessions_with_errors: 0,
          http_requests: 1,
          failed_http_requests: 0,
        },
      ],
    });

    const kpis = await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
    });

    // 4 / 0.1 + 3 / 0.5 + 2
    expect(kpis.sessions.value).toBe(48);
    expect(kpis.pageLoads.value).toBe(12 / 0.1 + 10 / 0.5 + 5);
    expect(kpis.jsErrors.value).toBe(1 / 0.1 + 2 / 0.5);
    // The share of the sessions without an error is over the extrapolated sessions: 1 - 18 / 48.
    expect(kpis.errorFreeSessions.value).toBeCloseTo(1 - (1 / 0.1 + 1 / 0.5) / 48);
    expect(kpis.counts.sessionsWithErrors).toBe(12);
    expect(kpis.counts.httpRequests).toBe(5 / 0.1 + 4 / 0.5 + 1);
    // Samples of a percentile are not sessions: they stay as many as were measured.
    expect(kpis.counts.loadTimeSamples).toBe(100);
    expect(kpis.loadTime.value).toBe(1800);
  });

  it('leaves the session replay records out of every count', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
    });

    const queries = client.esql.query.mock.calls.map(
      ([request]) => (request as unknown as EsqlRequest).query
    );
    // They carry the session's id but not its sampling rate, so they would count it once more.
    expect(queries).toHaveLength(4);
    queries.forEach((query) => {
      expect(query).toContain('FROM logs-*.otel-*, -logs-rum.replay.otel-*, traces-*.otel-*');
    });
  });

  it('reads the previous period with the same queries, application and environment', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      environment: 'production',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      percentile: 95,
      kuery: { term: { 'user.id': 'u-1' } },
    });

    const calls = client.esql.query.mock.calls.map(
      ([request]) => request as unknown as EsqlRequest
    );
    const [load, loadPrevious, counts, countsPrevious] = [
      calls.find(({ query }) => !query.includes('BY session_rate')),
      calls.filter(({ query }) => !query.includes('BY session_rate'))[1],
      calls.find(({ query }) => query.includes('BY session_rate')),
      calls.filter(({ query }) => query.includes('BY session_rate'))[1],
    ];
    if (!load || !loadPrevious || !counts || !countsPrevious) {
      throw new Error('Expected both queries over both periods');
    }
    expect(load.query).toBe(loadPrevious.query);
    expect(counts.query).toBe(countsPrevious.query);
    expect(load.query).toContain(
      'PERCENTILE(attributes.browser.navigation_timing.load_event_end, 95)'
    );
    for (const { query } of [load, counts]) {
      expect(query).toContain('WHERE filter_browser IN ("Chrome")');
    }

    const ranges = [load, loadPrevious, counts, countsPrevious].map(({ filter }) =>
      JSON.stringify(filter)
        .match(/"gte":(\d+),"lt":(\d+)/)
        ?.slice(1)
        .map(Number)
    );
    expect(ranges).toEqual([
      [2 * HOUR, 3 * HOUR],
      [HOUR, 2 * HOUR],
      [2 * HOUR, 3 * HOUR],
      [HOUR, 2 * HOUR],
    ]);
    calls.forEach(({ filter }) => {
      const text = JSON.stringify(filter);
      expect(text).toContain('storefront-web');
      expect(text).toContain('production');
      expect(text).toContain('u-1');
    });
  });

  it('gives the KPIs of one period alone, with the counts of its session rates added up', async () => {
    const { client, esClient } = createTracedEsClientMock();
    mockKpis(client, {
      current: [CURRENT_ROW],
      currentCounts: [
        { ...CURRENT_COUNTS, session_rate: 0.5, page_loads: 10, sessions: 4, js_errors: 1 },
        { ...CURRENT_COUNTS, session_rate: 1, page_loads: 5, sessions: 2, js_errors: 0 },
      ],
    });

    const kpis = await getOtelPeriodKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      operationName: 'get_baseline_kpis',
    });

    expect(kpis).toMatchObject({ sessions: 10, pageLoads: 25, jsErrors: 2, loadTime: 1800 });
    // Both queries run over the period, named after the search.
    expect(client.esql.query).toHaveBeenCalledTimes(2);
  });

  it('has no ratio or duration without the data, and zero counts', async () => {
    const { client, esClient } = createTracedEsClientMock();
    // Columns every document has null for are left out of the response.
    mockKpis(client, {
      current: [{}],
      previous: [{}],
      currentCounts: [{ session_rate: 1, page_loads: 0, sessions: 0 }],
      previousCounts: [{ session_rate: 1, page_loads: 0, sessions: 0 }],
    });

    const kpis = await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: HOUR,
      end: 2 * HOUR,
    });

    expect(kpis.sessions).toEqual({ value: 0, previous: 0, delta: 0 });
    expect(kpis.errorFreeSessions).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.loadTime.value).toBeNull();
    expect(kpis.failedHttpRequests.value).toBeNull();
    expect(kpis.requestLatency.value).toBeNull();
  });

  it('keeps error-free sessions within 0 and 100% when the estimates overlap', async () => {
    const { client, esClient } = createTracedEsClientMock();
    // COUNT_DISTINCT estimates: more sessions with errors than sessions in all.
    mockKpis(client, {
      current: [CURRENT_ROW],
      currentCounts: [{ ...CURRENT_COUNTS, sessions: 5000, sessions_with_errors: 5012 }],
    });

    const kpis = await getOtelOverviewKpis({
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
    });

    expect(kpis.errorFreeSessions.value).toBe(0);
  });

  it('has no data when the OTel indices do not exist', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockRejectedValue(
      new errors.ResponseError({
        statusCode: 400,
        body: { error: { type: 'verification_exception', reason: 'Unknown index [logs-*]' } },
        headers: {},
        warnings: null,
        meta: {} as never,
      })
    );

    await expect(
      getOtelOverviewKpis({ esClient, serviceName: 'storefront-web', start: HOUR, end: 2 * HOUR })
    ).resolves.toMatchObject({ pageLoads: { value: 0 }, loadTime: { value: null } });
  });
});
