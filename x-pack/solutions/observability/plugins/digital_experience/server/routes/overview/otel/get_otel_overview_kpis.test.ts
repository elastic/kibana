/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errors } from '@elastic/elasticsearch';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import {
  comparePeriodKpis,
  getOtelOverviewKpis,
  getOtelPeriodKpis,
  withoutCounts,
  withoutPrevious,
} from './get_otel_overview_kpis';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Summaries that stop at `until`, lagging past five minutes, as with the default schedule. */
const reach = (until: number) => ({
  until,
  lagThresholdMs: 5 * MINUTE,
  // The ranges here are early in the epoch, so the summaries reach back past all of them.
  from: 0,
  summarizedFrom: null,
});

// The ranges are early in the epoch: now must be within the summaries' retention of them.
beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(DAY);
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** The load time and the latency, which sampling doesn't skew. */
const CURRENT_ROW = {
  load_time: 1800,
  load_time_samples: 100,
  request_duration: 250_000_000,
};
const PREVIOUS_ROW = {
  load_time: 2000,
  load_time_samples: 90,
  request_duration: 200_000_000,
};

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

/** The columns of a summaries row, with none of the counts. */
const EMPTY_SUMMARY = {
  recorded_sessions: 0,
  sessions: null,
  sessions_with_errors: null,
  page_loads: null,
  js_errors: null,
  http_requests: null,
  failed_http_requests: null,
  load_time_samples: null,
  timed_http_requests: null,
  load_time: null,
  request_duration_ms: null,
  crossing_sessions: null,
  crossing_page_loads: null,
  crossing_js_errors: null,
  crossing_http_requests: null,
  crossing_failed_http_requests: null,
  crossing_load_time_samples: null,
  crossing_timed_http_requests: null,
};

const summaryRow = (columns: Record<string, number | null>) => ({ ...EMPTY_SUMMARY, ...columns });

const isSummariesQuery = ({ query }: EsqlRequest) =>
  query.includes('FROM digital-experience-sessions-browser-*');

/**
 * Answers each of the route's queries with its own rows, whatever the order they run in: the
 * summaries' one per period, and the events' four (the load time and the counts per session rate,
 * over the current and the previous period, which starts at `previousStart`). The summaries have
 * no session unless `summaries` says otherwise.
 */
const mockKpis = (
  client: ReturnType<typeof createTracedEsClientMock>['client'],
  rows: {
    current?: Record<string, unknown>[];
    previous?: Record<string, unknown>[];
    currentCounts?: Record<string, unknown>[];
    previousCounts?: Record<string, unknown>[];
    summaries?: { current?: Record<string, unknown>; previous?: Record<string, unknown> };
  },
  previousStart = HOUR
) => {
  client.esql.query.mockImplementation(((request: EsqlRequest) => {
    const filter = JSON.stringify(request.filter);
    const isPrevious =
      filter.includes(`"gte":${previousStart},`) ||
      filter.includes(`"gte":"${new Date(previousStart).toISOString()}"`);
    if (isSummariesQuery(request)) {
      const summary = isPrevious ? rows.summaries?.previous : rows.summaries?.current;
      return Promise.resolve(esqlResponse([summaryRow((summary ?? {}) as never)]));
    }
    const isCounts = request.query.includes('BY session_rate');
    const answers = isCounts
      ? { current: rows.currentCounts, previous: rows.previousCounts }
      : { current: rows.current, previous: rows.previous };
    const answer = isPrevious ? answers.previous : answers.current;
    return Promise.resolve(esqlResponse(answer ?? []));
  }) as never);
};

/** The ES|QL queries the route ran on the summaries, and on the events. */
const queriesOf = (client: ReturnType<typeof createTracedEsClientMock>['client']) => {
  const requests = client.esql.query.mock.calls.map(([request]) => request as EsqlRequest);
  return {
    summaries: requests.filter(isSummariesQuery),
    events: requests.filter((request) => !isSummariesQuery(request)),
  };
};

/** The first event is at the start of time unless a test says otherwise: the events cover every range. */
const setup = () => {
  const mock = createTracedEsClientMock();
  mock.client.search.mockResolvedValue({ hits: { hits: [{ sort: ['0'] }] } } as never);
  return mock;
};

/** The searches on the session summaries, which the Session Apdex's rating counts come from. */
const summariesSearches = (client: ReturnType<typeof createTracedEsClientMock>['client']) =>
  client.search.mock.calls
    .map(([request]) => request as unknown as { index: string; query: unknown; aggs: unknown })
    .filter(({ index }) => index === LOCAL_INDICES.browserSessions);

interface RatingCounts {
  good: number;
  tolerating: number;
  frustrated: number;
}

/**
 * Answers the scores search of the summaries with each period's rating counts, and every other
 * search as before. The period before starts at `previousStart`.
 */
const mockSummariesRatings = (
  client: ReturnType<typeof createTracedEsClientMock>['client'],
  ratings: { current?: RatingCounts; previous?: RatingCounts } = {},
  previousStart = DAY,
  /** The sessions each recorded one stands for (`1 / session.sampling_rate`). */
  sessionsEach = 1
) => {
  const otherSearches = client.search.getMockImplementation();
  client.search.mockImplementation(((request: { index: string; query: unknown }) => {
    if (request.index !== LOCAL_INDICES.browserSessions) {
      return otherSearches?.(request as never);
    }
    const isPrevious = JSON.stringify(request.query).includes(
      `"${new Date(previousStart).toISOString()}"`
    );
    const periodRatings = isPrevious ? ratings.previous : ratings.current;
    const bucket = (count = 0) => ({
      doc_count: count,
      weight: { value: count * sessionsEach },
    });
    return Promise.resolve({
      aggregations: {
        experience: {
          buckets: {
            good: bucket(periodRatings?.good),
            tolerating: bucket(periodRatings?.tolerating),
            frustrated: bucket(periodRatings?.frustrated),
          },
        },
      },
    });
  }) as never);
};

describe('getOtelOverviewKpis', () => {
  it('compares each KPI with the period of equal length before', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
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
      experience: { good: 0, tolerating: 0, frustrated: 0 },
      experienceSamples: 0,
      httpRequests: 50,
      failedHttpRequests: 5,
    });
  });

  it('names the application threshold the sessions are rated with, the default when none is saved', async () => {
    const { client, esClient } = setup();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });
    const range = {
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
    };

    const byDefault = await getOtelOverviewKpis(range);
    const saved = await getOtelOverviewKpis({
      ...range,
      apdexThreshold: { thresholdMs: 2000, isDefault: false },
    });

    expect(byDefault.apdexThreshold).toEqual({ thresholdMs: 3000, isDefault: true });
    expect(saved.apdexThreshold).toEqual({ thresholdMs: 2000, isDefault: false });
    // The events rate no session, so their queries carry no T.
    for (const { query } of queriesOf(client).events) {
      expect(query).not.toContain('apdex');
    }
  });

  it('has no load time without a timed page load, not 0', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [{ load_time_samples: 0 }],
      previous: [{}],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
    });

    expect(kpis.loadTime).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.counts.loadTimeSamples).toBe(0);
  });

  it('reads the Session Apdex from the summaries when a short range takes the other KPIs from the events', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });
    mockSummariesRatings(
      client,
      {
        current: { good: 30, tolerating: 10, frustrated: 0 },
        previous: { good: 20, tolerating: 10, frustrated: 10 },
      },
      HOUR
    );

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
    });

    // The range is shorter than the summaries are tried for: the counts come from the events.
    expect(queriesOf(client).summaries).toHaveLength(0);
    expect(kpis.sessions.value).toBe(40);
    expect(kpis.experienceScore).toEqual({ value: 0.875, previous: 0.625, delta: 0.25 });
    expect(kpis.counts.experience).toEqual({ good: 30, tolerating: 10, frustrated: 0 });
  });

  it('has no Session Apdex without summaries, and does not search them', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: null,
    });

    expect(summariesSearches(client)).toHaveLength(0);
    expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.counts.experience).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
  });

  it("scores on this cluster's reach without a comparison when the view reads no summaries, as with remote clusters", async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });
    mockSummariesRatings(
      client,
      {
        current: { good: 30, tolerating: 10, frustrated: 0 },
        previous: { good: 20, tolerating: 10, frustrated: 10 },
      },
      HOUR
    );

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: null,
      scoredSummaries: reach(3 * HOUR),
    });

    // Only the current period: the comparison needs the view's own reach.
    expect(summariesSearches(client)).toHaveLength(1);
    expect(kpis.experienceScore).toEqual({ value: 0.875, previous: null, delta: null });
    expect(kpis.counts.experience).toEqual({ good: 30, tolerating: 10, frustrated: 0 });
  });

  it('has no Session Apdex when the range starts at or after the summaries reach', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(2 * HOUR),
    });

    expect(summariesSearches(client)).toHaveLength(0);
    expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
  });

  it('has no Session Apdex when the summaries start after the range start', async () => {
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      previous: [PREVIOUS_ROW],
      currentCounts: [CURRENT_COUNTS],
      previousCounts: [PREVIOUS_COUNTS],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: HOUR,
      end: 3 * HOUR,
      summaries: { ...reach(3 * HOUR), from: 2 * HOUR },
    });

    expect(summariesSearches(client)).toHaveLength(0);
    expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.counts.experience).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
  });

  describe('the changes the events make', () => {
    const PERIOD = {
      sessions: 40,
      sessionsWithErrors: 4,
      errorFreeSessions: 0.9,
      pageLoads: 120,
      loadTime: 1800,
      loadTimeSamples: 100,
      jsErrors: 6,
      httpRequests: 50,
      failedHttpRequests: 5,
      failedHttpRatio: 0.1,
      requestLatency: 250,
    };
    const EXPERIENCE = { good: 55, tolerating: 10, frustrated: 35 };
    const withSessionApdex = {
      ...comparePeriodKpis(PERIOD, PERIOD),
      experienceScore: { value: 0.6, previous: 0.7, delta: -0.1 },
    };
    const kpis = {
      ...withSessionApdex,
      counts: { ...withSessionApdex.counts, experience: EXPERIENCE },
    };

    it('keeps the Session Apdex comparison when the events do not cover the previous period', () => {
      const result = withoutPrevious(kpis);

      expect(result.sessions.previous).toBeNull();
      expect(result.requestLatency.previous).toBeNull();
      expect(result.experienceScore).toEqual({ value: 0.6, previous: 0.7, delta: -0.1 });
    });

    it('keeps the Session Apdex and its counts when there are no events', () => {
      const result = withoutCounts(kpis);

      expect(result.sessions.value).toBeNull();
      expect(result.pageLoads.value).toBeNull();
      expect(result.experienceScore).toEqual({ value: 0.6, previous: 0.7, delta: -0.1 });
      expect(result.counts.experience).toEqual(EXPERIENCE);
    });
  });

  it('returns the Discover query of each tile, with the environment, filters and KQL query', async () => {
    const { client, esClient } = setup();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    const { discover } = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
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
    const { client, esClient } = setup();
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
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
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
    const { client, esClient } = setup();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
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
    const { client, esClient } = setup();
    mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] });

    await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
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
      'PERCENTILE(TO_DOUBLE(attributes.browser.navigation_timing.load_event_end), 95)'
    );
    expect(load.query).toContain(
      'COUNT(TO_DOUBLE(attributes.browser.navigation_timing.load_event_end))'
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
    const { client, esClient } = setup();
    mockKpis(client, {
      current: [CURRENT_ROW],
      currentCounts: [
        { ...CURRENT_COUNTS, session_rate: 0.5, page_loads: 10, sessions: 4, js_errors: 1 },
        { ...CURRENT_COUNTS, session_rate: 1, page_loads: 5, sessions: 2, js_errors: 0 },
      ],
    });

    const kpis = await getOtelPeriodKpis({
      indices: LOCAL_INDICES,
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
    const { client, esClient } = setup();
    // Columns every document has null for are left out of the response.
    mockKpis(client, {
      current: [{}],
      previous: [{}],
      currentCounts: [{ session_rate: 1, page_loads: 0, sessions: 0 }],
      previousCounts: [{ session_rate: 1, page_loads: 0, sessions: 0 }],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: HOUR,
      end: 2 * HOUR,
      summaries: reach(2 * HOUR),
    });

    expect(kpis.sessions).toEqual({ value: 0, previous: 0, delta: 0 });
    expect(kpis.errorFreeSessions).toEqual({ value: null, previous: null, delta: null });
    expect(kpis.loadTime.value).toBeNull();
    expect(kpis.failedHttpRequests.value).toBeNull();
    expect(kpis.requestLatency.value).toBeNull();
  });

  it('keeps error-free sessions within 0 and 100% when the estimates overlap', async () => {
    const { client, esClient } = setup();
    // COUNT_DISTINCT estimates: more sessions with errors than sessions in all.
    mockKpis(client, {
      current: [CURRENT_ROW],
      currentCounts: [{ ...CURRENT_COUNTS, sessions: 5000, sessions_with_errors: 5012 }],
    });

    const kpis = await getOtelOverviewKpis({
      indices: LOCAL_INDICES,
      esClient,
      serviceName: 'storefront-web',
      start: 2 * HOUR,
      end: 3 * HOUR,
      summaries: reach(3 * HOUR),
    });

    expect(kpis.errorFreeSessions.value).toBe(0);
  });

  it('has no data when the OTel indices do not exist', async () => {
    const { client, esClient } = setup();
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
      getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        serviceName: 'storefront-web',
        start: HOUR,
        end: 2 * HOUR,
        summaries: null,
      })
    ).resolves.toMatchObject({ pageLoads: { value: 0 }, loadTime: { value: null } });
  });

  describe('with the session summaries', () => {
    // A day, and the one before it.
    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(3 * DAY + HOUR);
    });

    const DAY_RANGE = {
      serviceName: 'storefront-web',
      start: 2 * DAY,
      end: 3 * DAY,
      summaries: reach(3 * DAY),
    };

    const CURRENT_SUMMARY = {
      recorded_sessions: 40,
      sessions: 40,
      sessions_with_errors: 4,
      page_loads: 120,
      load_time_samples: 100,
      load_time: 2900,
      js_errors: 6,
      http_requests: 50,
      failed_http_requests: 5,
      request_duration_ms: 12_500,
      timed_http_requests: 50,
    };
    const PREVIOUS_SUMMARY = {
      recorded_sessions: 32,
      sessions: 32,
      sessions_with_errors: 2,
      page_loads: 100,
      load_time_samples: 90,
      load_time: 3100,
      js_errors: 3,
      http_requests: 40,
      failed_http_requests: 2,
      request_duration_ms: 8_000,
      timed_http_requests: 40,
    };
    const SUMMARIES = { current: CURRENT_SUMMARY, previous: PREVIOUS_SUMMARY };

    const quarter = (summarizedFrom: number | null) => ({
      indices: LOCAL_INDICES,
      serviceName: 'storefront-web',
      start: 100 * DAY,
      end: 190 * DAY,
      summaries: { ...reach(190 * DAY), from: 160 * DAY, summarizedFrom },
    });

    it('compares two retained quarters beyond the rebuild lookback', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, 10 * DAY);

      const kpis = await getOtelOverviewKpis({ esClient, ...quarter(10 * DAY) });

      expect(queriesOf(client).summaries).toHaveLength(2);
      expect(queriesOf(client).events).toHaveLength(0);
      expect(kpis.sessions).toEqual({ value: 40, previous: 32, delta: 8 });
    });

    it('compares both quarters from events when only events reach the previous start', async () => {
      const { client, esClient } = setup();
      client.search.mockResolvedValue({ hits: { hits: [{ sort: [String(10 * DAY)] }] } } as never);
      mockKpis(
        client,
        {
          currentCounts: [CURRENT_COUNTS],
          previousCounts: [PREVIOUS_COUNTS],
          current: [CURRENT_ROW],
          previous: [PREVIOUS_ROW],
          summaries: SUMMARIES,
        },
        10 * DAY
      );

      const kpis = await getOtelOverviewKpis({
        esClient,
        ...quarter(100 * DAY),
        environment: 'production',
      });

      expect(kpis.loadTime).toEqual({ value: 1800, previous: 2000, delta: -200 });
      expect(queriesOf(client).events).toHaveLength(4);
      const [[probe]] = client.search.mock.calls;
      expect(probe).toMatchObject({ index: LOCAL_INDICES.telemetryLogs, size: 1, _source: false });
      expect(JSON.stringify(probe?.query)).toContain('storefront-web');
      expect(JSON.stringify(probe?.query)).toContain('production');
      expect(JSON.stringify(probe?.query)).toContain(`"lt":${10 * DAY + 1}`);
    });

    it('keeps current summaries when the event history is forbidden', async () => {
      const { client, esClient } = setup();
      // Only the events are forbidden, the summaries' own search is not.
      client.search.mockImplementation(((request: { index: string }) =>
        request.index === LOCAL_INDICES.browserSessions
          ? Promise.resolve({})
          : Promise.reject(
              new errors.ResponseError({
                statusCode: 403,
                body: { error: { type: 'security_exception', reason: 'unauthorized' } },
                headers: {},
                warnings: null,
                meta: {} as never,
              })
            )) as never);
      mockKpis(client, { summaries: SUMMARIES }, 10 * DAY);

      const kpis = await getOtelOverviewKpis({ esClient, ...quarter(100 * DAY) });

      expect(kpis.sessions).toEqual({ value: 40, previous: null, delta: null });
      expect(queriesOf(client).events).toHaveLength(0);
    });

    it('keeps the selected quarter when the previous one is only partially retained', async () => {
      const { client, esClient } = setup();
      client.search.mockResolvedValue({ hits: { hits: [] } } as never);
      mockKpis(client, { summaries: SUMMARIES }, 10 * DAY);

      const kpis = await getOtelOverviewKpis({ esClient, ...quarter(10 * DAY + 1) });

      expect(queriesOf(client).summaries).toHaveLength(1);
      expect(queriesOf(client).events).toHaveLength(0);
      expect(kpis.sessions).toEqual({ value: 40, previous: null, delta: null });
      expect(kpis.loadTime).toEqual({ value: 2900, previous: null, delta: null });
      expect(kpis.counts.loadTimeSamples).toBe(100);
    });

    describe('when a query reads events', () => {
      const QUERY = { term: { 'url.path': '/checkout' } };
      const eventsRange = { ...DAY_RANGE, indices: LOCAL_INDICES, kuery: QUERY };
      const EVENT_ROWS = {
        currentCounts: [CURRENT_COUNTS],
        previousCounts: [PREVIOUS_COUNTS],
        current: [CURRENT_ROW],
        previous: [PREVIOUS_ROW],
      };

      it('says where the events start when they do not reach the time range', async () => {
        const { client, esClient } = setup();
        client.search.mockResolvedValue({
          hits: { hits: [{ sort: [String(2 * DAY + HOUR)] }] },
        } as never);
        mockKpis(client, EVENT_ROWS, DAY);

        const kpis = await getOtelOverviewKpis({ esClient, ...eventsRange });

        expect(kpis.eventsCoverage).toEqual({ from: 2 * DAY + HOUR });
        expect(kpis.sessions).toEqual({ value: 40, previous: null, delta: null });
        // The period before the events is no measured zero: no comparison, whatever the KPI.
        expect(kpis.pageLoads).toEqual({ value: 120, previous: null, delta: null });
        expect(kpis.loadTime).toEqual({ value: 1800, previous: null, delta: null });
        expect(kpis.errorFreeSessions.value).toBeCloseTo(0.9);
        expect(kpis.errorFreeSessions.previous).toBeNull();
        expect(kpis.errorFreeSessions.delta).toBeNull();
        // The first event of the application, not the first one that matches the query.
        const [[probe]] = client.search.mock.calls;
        expect(JSON.stringify(probe?.query)).not.toContain('/checkout');
        expect(JSON.stringify(probe?.query)).toContain('storefront-web');
      });

      it('looks for the first event in the traces too, which the sessions are counted from', async () => {
        const { client, esClient } = setup();
        client.search.mockResolvedValue({ hits: { hits: [{ sort: [String(DAY)] }] } } as never);
        mockKpis(client, EVENT_ROWS, DAY);

        await getOtelOverviewKpis({ esClient, ...eventsRange });

        const [[probe]] = client.search.mock.calls;
        expect(probe?.index).toBe(`${LOCAL_INDICES.telemetryLogs},${LOCAL_INDICES.traces}`);
      });

      it('has no counts, not zeros, when there are no events at all', async () => {
        const { client, esClient } = setup();
        client.search.mockResolvedValue({ hits: { hits: [] } } as never);
        mockKpis(client, {}, DAY);

        const kpis = await getOtelOverviewKpis({ esClient, ...eventsRange });

        expect(kpis.eventsCoverage).toEqual({ from: null });
        expect(kpis.sessions).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.pageLoads).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.jsErrors).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.counts.experience).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
        // The threshold is still said, to explain the score once there is one.
        expect(kpis.apdexThreshold).toEqual({ thresholdMs: 3000, isDefault: true });
      });

      it('has no counts either when the events start after the whole time range', async () => {
        const { client, esClient } = setup();
        const first = 3 * DAY + 5 * HOUR;
        client.search.mockResolvedValue({ hits: { hits: [{ sort: [String(first)] }] } } as never);
        mockKpis(client, EVENT_ROWS, DAY);

        const kpis = await getOtelOverviewKpis({ esClient, ...eventsRange });

        // A past range is not "no events at all": the recent ones show where they start.
        expect(kpis.eventsCoverage).toEqual({ from: first });
        expect(kpis.sessions).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.pageLoads).toEqual({ value: null, previous: null, delta: null });
        // The probe has no upper bound at the end of the time range, only now.
        const [[probe]] = client.search.mock.calls;
        expect(JSON.stringify(probe?.query)).toContain(`"lt":${3 * DAY + HOUR + 1}`);
      });

      it('says nothing when the events reach the start of the time range', async () => {
        const { client, esClient } = setup();
        client.search.mockResolvedValue({ hits: { hits: [{ sort: [String(2 * DAY)] }] } } as never);
        mockKpis(client, EVENT_ROWS, DAY);

        const kpis = await getOtelOverviewKpis({ esClient, ...eventsRange });

        expect(kpis).not.toHaveProperty('eventsCoverage');
        expect(kpis.sessions.value).toBe(40);
      });

      it('does not look for the events of a request the summaries answer', async () => {
        const { client, esClient } = setup();
        mockKpis(client, { summaries: SUMMARIES }, DAY);

        const kpis = await getOtelOverviewKpis({
          esClient,
          ...DAY_RANGE,
          indices: LOCAL_INDICES,
        });

        // Only the summaries' own searches, not a probe of the events.
        expect(client.search).toHaveBeenCalledTimes(summariesSearches(client).length);
        expect(kpis).not.toHaveProperty('eventsCoverage');
      });

      it('does not say anything when the summaries do not reach the time range either', async () => {
        const { client, esClient } = setup();
        mockKpis(client, EVENT_ROWS, DAY);

        const kpis = await getOtelOverviewKpis({
          esClient,
          ...eventsRange,
          summaries: { ...reach(3 * DAY), from: 2 * DAY + HOUR },
        });

        expect(client.search).not.toHaveBeenCalled();
        expect(kpis).not.toHaveProperty('eventsCoverage');
      });
    });

    it.each([null, 100 * DAY + 1])(
      'uses events when the current quarter is not covered (summarizedFrom: %s)',
      async (summarizedFrom) => {
        const { client, esClient } = setup();
        mockKpis(client, { summaries: SUMMARIES }, 10 * DAY);

        await getOtelOverviewKpis({ esClient, ...quarter(summarizedFrom) });

        expect(queriesOf(client).summaries).toHaveLength(0);
        expect(queriesOf(client).events).toHaveLength(4);
      }
    );

    it('still checks crossing sessions when only the current quarter is retained', async () => {
      const { client, esClient } = setup();
      client.search.mockResolvedValue({ hits: { hits: [] } } as never);
      mockKpis(client, {
        summaries: { current: { ...CURRENT_SUMMARY, crossing_page_loads: 3 } },
      });

      await getOtelOverviewKpis({ esClient, ...quarter(100 * DAY) });

      expect(queriesOf(client).summaries).toHaveLength(1);
      expect(queriesOf(client).events).toHaveLength(4);
    });

    it('reads the ratings of the sessions that overlap each period from the summaries at the saved T', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);
      mockSummariesRatings(client, {
        current: { good: 70, tolerating: 20, frustrated: 10 },
        previous: { good: 76, tolerating: 16, frustrated: 8 },
      });

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        environment: 'production',
        apdexThreshold: { thresholdMs: 2000, isDefault: false },
      });

      expect(queriesOf(client).events).toHaveLength(0);
      expect(kpis.experienceScore.value).toBeCloseTo(0.8);
      expect(kpis.experienceScore.previous).toBeCloseTo(0.84);
      expect(kpis.experienceScore.delta).toBeCloseTo(-0.04);
      expect(kpis.apdexThreshold).toEqual({ thresholdMs: 2000, isDefault: false });
      expect(kpis.counts.experience).toEqual({ good: 70, tolerating: 20, frustrated: 10 });
      // The page loads' Apdex is per page, in Top pages: the response has none.
      expect(kpis).not.toHaveProperty('apdex');
      expect(kpis.counts).not.toHaveProperty('apdexSamples');
      const [current, previous] = summariesSearches(client);
      expect(current).toMatchObject({ index: LOCAL_INDICES.browserSessions, size: 0 });
      expect(Object.keys(current.aggs as object)).toEqual(['experience']);
      expect(JSON.stringify(current.query)).toContain('storefront-web');
      expect(JSON.stringify(current.query)).toContain('production');
      expect(JSON.stringify(current.query)).toContain(new Date(3 * DAY).toISOString());
      expect(JSON.stringify(previous.query)).toContain(new Date(DAY).toISOString());
    });

    it('scores the sessions of each period from the summaries as their Session Apdex', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);
      mockSummariesRatings(client, {
        current: { good: 55, tolerating: 10, frustrated: 35 },
        previous: { good: 70, tolerating: 20, frustrated: 10 },
      });

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        apdexThreshold: { thresholdMs: 2000, isDefault: false },
      });

      expect(kpis.experienceScore.value).toBeCloseTo(0.6);
      expect(kpis.experienceScore.previous).toBeCloseTo(0.8);
      expect(kpis.experienceScore.delta).toBeCloseTo(-0.2);
      expect(kpis.counts.experience).toEqual({ good: 55, tolerating: 10, frustrated: 35 });
      // The sessions are rated with the application's T.
      expect(JSON.stringify(summariesSearches(client)[0].aggs)).toContain(
        '"load_time.p75":{"gt":2000}'
      );
    });

    it('weights the ratings by the sampling rate, and counts the recorded sessions as the samples', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);
      // 10 recorded sessions at a rate of 0.1 stand for 100, but are still below the floor.
      mockSummariesRatings(client, { current: { good: 5, tolerating: 4, frustrated: 1 } }, DAY, 10);

      const kpis = await getOtelOverviewKpis({ indices: LOCAL_INDICES, esClient, ...DAY_RANGE });

      expect(kpis.counts.experience).toEqual({ good: 50, tolerating: 40, frustrated: 10 });
      expect(kpis.counts.experienceSamples).toBe(10);
      expect(kpis.experienceScore.value).toBeCloseTo(0.7);
    });

    it('has no previous Session Apdex when the previous period is not compared', async () => {
      const { client, esClient } = setup();
      client.search.mockResolvedValue({ hits: { hits: [] } } as never);
      mockKpis(client, { summaries: SUMMARIES }, 10 * DAY);
      mockSummariesRatings(
        client,
        { current: { good: 70, tolerating: 20, frustrated: 10 } },
        10 * DAY
      );

      const kpis = await getOtelOverviewKpis({ esClient, ...quarter(10 * DAY + 1) });

      expect(summariesSearches(client)).toHaveLength(1);
      expect(kpis.experienceScore.value).toBeCloseTo(0.8);
      expect(kpis.experienceScore.previous).toBeNull();
      expect(kpis.experienceScore.delta).toBeNull();
    });

    describe('Session Apdex', () => {
      const CURRENT_RATINGS = { good: 55, tolerating: 10, frustrated: 35 };
      const PREVIOUS_RATINGS = { good: 70, tolerating: 20, frustrated: 10 };
      const EVENT_ROWS = {
        currentCounts: [CURRENT_COUNTS],
        previousCounts: [PREVIOUS_COUNTS],
        current: [CURRENT_ROW],
        previous: [PREVIOUS_ROW],
      };

      it('is read from the summaries when more than 2% of the sessions cross the range edges and the other KPIs come from the events', async () => {
        const { client, esClient } = setup();
        mockKpis(
          client,
          {
            ...EVENT_ROWS,
            summaries: { current: { ...CURRENT_SUMMARY, sessions: 100, crossing_sessions: 20 } },
          },
          DAY
        );
        mockSummariesRatings(client, { current: CURRENT_RATINGS, previous: PREVIOUS_RATINGS });

        const kpis = await getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          ...DAY_RANGE,
        });

        expect(queriesOf(client).events).toHaveLength(4);
        expect(kpis.sessions.value).toBe(40);
        expect(kpis.experienceScore.value).toBeCloseTo(0.6);
        expect(kpis.experienceScore.previous).toBeCloseTo(0.8);
        expect(kpis.counts.experience).toEqual(CURRENT_RATINGS);
      });

      it.each([
        ['a page filter', { filters: { pageUrl: [{ value: '/checkout', exclude: false }] } }],
        ['a query', { kuery: { term: { 'url.path': '/checkout' } } }],
      ])('is null with %s, and the summaries are not searched', async (_, narrowing) => {
        const { client, esClient } = setup();
        mockKpis(client, EVENT_ROWS, DAY);
        mockSummariesRatings(client, { current: CURRENT_RATINGS, previous: PREVIOUS_RATINGS });

        const kpis = await getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          ...DAY_RANGE,
          ...narrowing,
        });

        expect(summariesSearches(client)).toHaveLength(0);
        expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.counts.experience).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
      });

      it.each([
        ['has no comparison checkpoint (it lags the range end)', reach(3 * DAY - HOUR)],
        ['starts after the previous period', { ...reach(3 * DAY), summarizedFrom: DAY + HOUR }],
      ])('has no previous score when the summaries %s', async (_, summaries) => {
        const { client, esClient } = setup();
        mockKpis(client, { ...EVENT_ROWS, summaries: SUMMARIES }, DAY);
        mockSummariesRatings(client, { current: CURRENT_RATINGS, previous: PREVIOUS_RATINGS });

        const kpis = await getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          ...DAY_RANGE,
          summaries,
        });

        expect(summariesSearches(client)).toHaveLength(1);
        expect(kpis.experienceScore.value).toBeCloseTo(0.6);
        expect(kpis.experienceScore.previous).toBeNull();
        expect(kpis.experienceScore.delta).toBeNull();
      });

      it('is null, not an error, when the user cannot read the summaries', async () => {
        const { client, esClient } = setup();
        mockKpis(client, { summaries: SUMMARIES }, DAY);
        client.search.mockImplementation(((request: { index: string }) =>
          request.index === LOCAL_INDICES.browserSessions
            ? Promise.reject(
                new errors.ResponseError({
                  statusCode: 403,
                  body: { error: { type: 'security_exception', reason: 'unauthorized' } },
                  headers: {},
                  warnings: null,
                  meta: {} as never,
                })
              )
            : Promise.resolve({ hits: { hits: [] } })) as never);

        const kpis = await getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          ...DAY_RANGE,
        });

        expect(kpis.sessions).toEqual({ value: 40, previous: 32, delta: 8 });
        expect(kpis.experienceScore).toEqual({ value: null, previous: null, delta: null });
        expect(kpis.counts.experience).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
      });
    });

    it('reads every KPI from the summaries, with no events query', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        percentile: 95,
      });

      const { summaries, events } = queriesOf(client);
      expect(events).toHaveLength(0);
      expect(summaries).toHaveLength(2);
      expect(kpis.sessions).toEqual({ value: 40, previous: 32, delta: 8 });
      expect(kpis.errorFreeSessions.value).toBeCloseTo(0.9);
      expect(kpis.errorFreeSessions.previous).toBeCloseTo(0.9375);
      expect(kpis.pageLoads).toEqual({ value: 120, previous: 100, delta: 20 });
      expect(kpis.loadTime).toEqual({ value: 2900, previous: 3100, delta: -200 });
      expect(kpis.jsErrors).toEqual({ value: 6, previous: 3, delta: 3 });
      expect(kpis.failedHttpRequests.value).toBeCloseTo(0.1);
      expect(kpis.requestLatency).toEqual({ value: 250, previous: 200, delta: 50 });
      expect(kpis.counts).toEqual({
        sessionsWithErrors: 4,
        loadTimeSamples: 100,
        experience: { good: 0, tolerating: 0, frustrated: 0 },
        experienceSamples: 0,
        httpRequests: 50,
        failedHttpRequests: 5,
      });
      // The sessions' histograms merge, cast for ES|QL's PERCENTILE.
      expect(summaries[0].query).toContain('PERCENTILE(load_time.histogram::TDIGEST, 95)');
    });

    it('scales each count by the sessions each sampled one stands for, as the events do', async () => {
      const { client, esClient } = setup();
      mockKpis(
        client,
        // 10% of 4 sessions with 12 page loads, and 2 recorded in full with 5: the query sums them
        // scaled, the timings and samples as recorded.
        {
          summaries: {
            current: {
              ...CURRENT_SUMMARY,
              recorded_sessions: 6,
              sessions: 4 / 0.1 + 2,
              page_loads: 12 / 0.1 + 5.000001,
              load_time_samples: 17,
            },
            previous: PREVIOUS_SUMMARY,
          },
        },
        DAY
      );

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
      });

      expect(kpis.sessions.value).toBe(42);
      expect(kpis.pageLoads.value).toBe(125);
      expect(kpis.counts.loadTimeSamples).toBe(17);
      const [{ query }] = queriesOf(client).summaries;
      expect(query).toContain('weight = 1 / TO_DOUBLE(session.sampling_rate)');
      expect(query).toContain('sessions = SUM(weight)');
      expect(query).toContain('page_loads = SUM(page_load_count * weight)');
      expect(query).toContain('load_time_samples = SUM(load_time.count)');
    });

    it('keeps the summaries while the sessions crossing the edges hold at most 2% of each count', async () => {
      const { client, esClient } = setup();
      mockKpis(
        client,
        {
          summaries: {
            // 2 of 120 page loads, and 1 of 40 sessions: one under 50 is left out.
            current: { ...CURRENT_SUMMARY, crossing_page_loads: 2, crossing_sessions: 1 },
            previous: PREVIOUS_SUMMARY,
          },
        },
        DAY
      );

      await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
      });

      const { summaries, events } = queriesOf(client);
      expect(events).toHaveLength(0);
      expect(summaries[0].query).toContain(
        `is_crossing = (start_time < TO_DATETIME("${new Date(2 * DAY).toISOString()}")`
      );
      expect(summaries[0].query).toContain(
        'crossing_page_loads = SUM(page_load_count * weight) WHERE is_crossing'
      );
    });

    it('reads every KPI from the events when the sessions crossing an edge of either period hold more than 2% of a count', async () => {
      const { client, esClient } = setup();
      mockKpis(
        client,
        {
          current: [CURRENT_ROW],
          currentCounts: [CURRENT_COUNTS],
          summaries: {
            current: CURRENT_SUMMARY,
            // 2 of the previous period's 90 load time samples.
            previous: { ...PREVIOUS_SUMMARY, crossing_load_time_samples: 2 },
          },
        },
        DAY
      );

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
      });

      expect(kpis.sessions.value).toBe(40);
      // Both periods' timings and counts.
      expect(queriesOf(client).events).toHaveLength(4);
    });

    it('reads the sessions that overlap each period, with the environment and the filters', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);

      await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        environment: 'production',
        filters: {
          browser: [{ value: 'Chrome', exclude: false }],
          country: [{ value: 'DE', exclude: true }],
        },
      });

      const [current, previous] = queriesOf(client).summaries.map(({ filter }) =>
        JSON.stringify(filter)
      );
      expect(current).toContain('storefront-web');
      expect(current).toContain('production');
      expect(current).toContain('"user_agent.browser":["Chrome"]');
      expect(current).toContain('"must_not":[{"terms":{"geo.country_iso":["DE"]}}]');
      expect(current).toContain(new Date(3 * DAY).toISOString());
      expect(previous).toContain(new Date(2 * DAY).toISOString());
      expect(previous).toContain(new Date(DAY).toISOString());
    });

    it.each([
      ['a KQL query', { kuery: { term: { 'user.id': 'u-1' } } }],
      ['a page filter', { filters: { pageUrl: [{ value: '/cart', exclude: false }] } }],
      ['a URL text filter', { filters: { pageContains: [{ value: 'cart', exclude: false }] } }],
    ])('reads every KPI from the events with %s', async (_name, narrowing) => {
      const { client, esClient } = setup();
      mockKpis(
        client,
        { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS], summaries: SUMMARIES },
        DAY
      );

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        ...narrowing,
      });

      const { summaries, events } = queriesOf(client);
      expect(summaries).toHaveLength(0);
      expect(kpis.sessions.value).toBe(40);
      // Both periods' timings and counts.
      expect(events).toHaveLength(4);
    });

    it('reads every KPI from the events when the user cannot read the summaries', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS] }, DAY);
      const answerEvents = client.esql.query.getMockImplementation();
      client.esql.query.mockImplementation(((request: EsqlRequest) =>
        isSummariesQuery(request)
          ? Promise.reject(
              new errors.ResponseError({
                statusCode: 403,
                body: { error: { type: 'security_exception', reason: 'unauthorized' } },
                headers: {},
                warnings: null,
                meta: {} as never,
              })
            )
          : answerEvents?.(request as never)) as never);

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
      });

      expect(kpis.sessions.value).toBe(40);
      // Both periods' timings and counts.
      expect(queriesOf(client).events).toHaveLength(4);
    });

    it('does not hide another failure of the summaries behind the events', async () => {
      const { client, esClient } = setup();
      client.esql.query.mockRejectedValue(new Error('shard failure'));

      await expect(
        getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          ...DAY_RANGE,
        })
      ).rejects.toThrow('shard failure');
      expect(queriesOf(client).events).toHaveLength(0);
    });

    it('has the sessions of one period only when the other has none', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: { current: CURRENT_SUMMARY } }, DAY);

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
      });

      expect(kpis.sessions).toEqual({ value: 40, previous: 0, delta: 40 });
      expect(kpis.errorFreeSessions.previous).toBeNull();
    });

    it.each([
      ['reach a range shorter than 6 hours', 2 * DAY, 2 * DAY + 5 * HOUR, reach(3 * DAY)],
      ['lag more than 1% of the range', 2 * DAY, 3 * DAY, reach(3 * DAY - 20 * MINUTE)],
      ['are not there or are rebuilt', 2 * DAY, 3 * DAY, null],
    ])(
      'reads every KPI from the events when the summaries %s',
      async (_name, start, end, summaries) => {
        const { client, esClient } = setup();
        mockKpis(
          client,
          { current: [CURRENT_ROW], currentCounts: [CURRENT_COUNTS], summaries: SUMMARIES },
          DAY
        );

        const kpis = await getOtelOverviewKpis({
          indices: LOCAL_INDICES,
          esClient,
          serviceName: 'storefront-web',
          start,
          end,
          summaries,
        });

        expect(queriesOf(client).summaries).toHaveLength(0);
        expect(kpis.sessions.value).toBe(40);
        // Both periods' timings and counts.
        expect(queriesOf(client).events).toHaveLength(4);
      }
    );

    it('reads the summaries of a range up to now long enough to hide their usual lag', async () => {
      const { client, esClient } = setup();
      mockKpis(client, { summaries: SUMMARIES }, DAY);

      const kpis = await getOtelOverviewKpis({
        indices: LOCAL_INDICES,
        esClient,
        ...DAY_RANGE,
        summaries: reach(3 * DAY - 2 * MINUTE),
      });

      expect(queriesOf(client).summaries).toHaveLength(2);
      expect(kpis.sessions).toEqual({ value: 40, previous: 32, delta: 8 });
    });
  });
});
