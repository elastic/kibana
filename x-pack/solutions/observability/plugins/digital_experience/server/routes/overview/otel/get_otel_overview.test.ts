/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { SESSIONS_LOOKBACK_DAYS } from '../../../../common/sessions';
import { getOtelOverview } from './get_otel_overview';

// A vital whose first `good` samples are good and the rest poor, none between the thresholds.
const vital = (value: number | null, samples: number, good = samples) => ({
  doc_count: samples,
  p75: { values: value === null ? [] : [{ key: 75, value }] },
  upToGood: { doc_count: good },
  upToNeedsImprovement: { doc_count: good },
});

const NO_VITAL = { p75Ms: null, sampleCount: 0, ratings: null };

const ALL_GOOD = { good: 1, needsImprovement: 0, poor: 0 };

const NO_FILTER_VALUES = {
  browser: [],
  os: [],
  device: [],
  country: [],
  appVersion: [],
  pageUrl: [],
  pageContains: [],
};

const filterValues = (...values: Array<[key: string, count: number]>) => ({
  values: { buckets: values.map(([key, count]) => ({ key, doc_count: count })) },
});

const terms = (...keys: string[]) => ({ buckets: keys.map((key) => ({ key })) });

const trendBucket = (
  timestamp: number,
  pageLoads: number,
  loadTimePercentileMs: number | null
) => ({
  key: timestamp,
  doc_count: pageLoads,
  // Sessions recorded in full: a page load stands for one.
  weight: { value: pageLoads },
  loadTime: {
    values: loadTimePercentileMs === null ? [] : [{ key: 75, value: loadTimePercentileMs }],
  },
});

const logsAggregations = ({
  pageLoads = 0,
  loadTimePercentileMs = null as number | null,
  trend = [] as ReturnType<typeof trendBucket>[],
  environments = [] as string[],
  environmentNames = [] as string[],
  notDefined = 0,
  vitals = {},
} = {}) => ({
  environments: terms(...environments),
  environmentNames: terms(...environmentNames),
  environmentNotDefined: { doc_count: notDefined },
  inEnvironment: {
    pageLoads: {
      doc_count: pageLoads,
      weight: { value: pageLoads },
      loadTime: {
        values: loadTimePercentileMs === null ? [] : [{ key: 75, value: loadTimePercentileMs }],
      },
      trend: { buckets: trend },
    },
    lcp: vital(null, 0),
    inp: vital(null, 0),
    cls: vital(null, 0),
    fcp: vital(null, 0),
    ttfb: vital(null, 0),
    ...vitals,
  },
});

const setup = ({ logs }: { logs?: unknown }) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockImplementation((async () => ({ aggregations: logs })) as never);
  return esClient;
};

const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 10,
  end: 20,
  histogram: { interval: { value: 1, unit: 's' as const }, timeZone: 'UTC' },
  summaries: null,
};

describe('getOtelOverview', () => {
  it('maps the logs of the application to its Overview', async () => {
    const esClient = setup({
      logs: logsAggregations({
        pageLoads: 12,
        loadTimePercentileMs: 2412.5,
        environments: ['production'],
        vitals: {
          lcp: vital(2412.5, 10),
          inp: vital(180.25, 4),
          cls: vital(0.3, 9),
          fcp: vital(1500.5, 10),
          ttfb: vital(950.75, 10, 4),
        },
      }),
    });

    await expect(getOtelOverview({ esClient, ...PARAMS })).resolves.toEqual({
      overview: {
        serviceName: 'shop',
        percentile: 75,
        pageLoads: { count: 12 },
        loadTime: { percentileMs: 2412.5 },
        webVitals: {
          lcp: { p75Ms: 2412.5, sampleCount: 10, ratings: ALL_GOOD },
          inp: { p75Ms: 180.25, sampleCount: 4, ratings: ALL_GOOD },
          cls: { p75: 0.3, sampleCount: 9, ratings: ALL_GOOD },
          fcp: { p75Ms: 1500.5, sampleCount: 10, ratings: ALL_GOOD },
          ttfb: {
            p75Ms: 950.75,
            sampleCount: 10,
            ratings: { good: 0.4, needsImprovement: 0, poor: 0.6 },
          },
        },
        trend: [],
        trendHistogram: { interval: { value: 1, unit: 's' }, start: 10, end: 20 },
      },
      environments: ['production'],
      filters: NO_FILTER_VALUES,
    });
  });

  it('counts page loads without a load event but leaves them out of the percentile', async () => {
    const esClient = setup({
      logs: logsAggregations({ pageLoads: 5, loadTimePercentileMs: 1800.5 }),
    });

    const { overview } = await getOtelOverview({ esClient, ...PARAMS });

    expect(overview.pageLoads.count).toBe(5);
    expect(overview.pageLoads).toEqual({ count: 5 });
    expect(overview.loadTime).toEqual({ percentileMs: 1800.5 });
  });

  it('returns every bucket of the trend, with no duration where nothing was timed', async () => {
    const esClient = setup({
      logs: logsAggregations({
        pageLoads: 3,
        trend: [trendBucket(1000, 2, 1500.5), trendBucket(2000, 0, null), trendBucket(3000, 1, 0)],
      }),
    });

    const { overview } = await getOtelOverview({ esClient, ...PARAMS });

    expect(overview.trend).toEqual([
      { timestamp: 1000, pageLoads: 2, loadTimePercentileMs: 1500.5 },
      { timestamp: 2000, pageLoads: 0, loadTimePercentileMs: null },
      { timestamp: 3000, pageLoads: 1, loadTimePercentileMs: 0 },
    ]);
    // The counts of the trend sum to the page loads KPI.
    expect(overview.trend.reduce((total, { pageLoads }) => total + pageLoads, 0)).toBe(
      overview.pageLoads.count
    );
  });

  it('counts the page loads as the sessions they come from stand for, in the total and each bucket', async () => {
    const esClient = setup({
      logs: {
        ...logsAggregations({ pageLoads: 5 }),
        inEnvironment: {
          ...logsAggregations({ pageLoads: 5 }).inEnvironment,
          pageLoads: {
            // 5 page loads of sessions recorded at 10%, 25 at 50%: 5 * 10 + 25 * 2 weights.
            doc_count: 30,
            weight: { value: 100.2 },
            loadTime: { values: [{ key: 75, value: 1800 }] },
            trend: {
              buckets: [
                { key: 1000, doc_count: 3, weight: { value: 30 }, loadTime: { values: [] } },
                { key: 2000, doc_count: 27, weight: { value: 70.2 }, loadTime: { values: [] } },
              ],
            },
          },
        },
      },
    });

    const { overview } = await getOtelOverview({ esClient, ...PARAMS });

    expect(overview.pageLoads.count).toBe(100);
    expect(overview.trend.map(({ pageLoads }) => pageLoads)).toEqual([30, 70]);
  });

  it('returns empty data, not measured zeros, when the indices hold nothing', async () => {
    const esClient = setup({ logs: undefined });

    await expect(getOtelOverview({ esClient, ...PARAMS })).resolves.toEqual({
      overview: {
        serviceName: 'shop',
        percentile: 75,
        pageLoads: { count: 0 },
        loadTime: { percentileMs: null },
        webVitals: {
          lcp: NO_VITAL,
          inp: NO_VITAL,
          cls: { p75: null, sampleCount: 0, ratings: null },
          fcp: NO_VITAL,
          ttfb: NO_VITAL,
        },
        trend: [],
        trendHistogram: { interval: { value: 1, unit: 's' }, start: 10, end: 20 },
      },
      environments: [],
      filters: NO_FILTER_VALUES,
    });
  });

  it('lists the values of every filter with their page loads', async () => {
    const esClient = setup({
      logs: {
        ...logsAggregations(),
        browserOptions: filterValues(['Chrome', 7], ['Firefox', 2]),
        osOptions: filterValues(['macOS', 9]),
        countryOptions: filterValues(['DE', 4]),
        appVersionOptions: filterValues(['1.3.0', 6], ['1.2.0', 3]),
        pageUrlOptions: filterValues(['https://shop.example.com/cart', 3]),
      },
    });

    const { filters } = await getOtelOverview({ esClient, ...PARAMS });

    expect(filters).toEqual({
      browser: [
        { key: 'Chrome', count: 7 },
        { key: 'Firefox', count: 2 },
      ],
      os: [{ key: 'macOS', count: 9 }],
      device: [],
      country: [{ key: 'DE', count: 4 }],
      appVersion: [
        { key: '1.3.0', count: 6 },
        { key: '1.2.0', count: 3 },
      ],
      pageUrl: [{ key: 'https://shop.example.com/cart', count: 3 }],
      pageContains: [],
    });
  });

  it('leaves out the values the routes would not accept back as a filter', async () => {
    const esClient = setup({
      logs: {
        ...logsAggregations(),
        browserOptions: filterValues(['x'.repeat(257), 5], ['Chrome', 2]),
      },
    });

    const { filters } = await getOtelOverview({ esClient, ...PARAMS });

    expect(filters.browser).toEqual([{ key: 'Chrome', count: 2 }]);
  });

  it('lists the environments of the application, "Not defined" first, whatever the selected one', async () => {
    const esClient = setup({
      logs: logsAggregations({
        environments: ['production'],
        environmentNames: ['staging', 'production'],
        notDefined: 2,
      }),
    });

    const { environments } = await getOtelOverview({
      ...PARAMS,
      esClient,
      environment: 'production',
    });

    expect(environments).toEqual(['ENVIRONMENT_NOT_DEFINED', 'production', 'staging']);
  });

  it('searches the OTel logs of the one application, passing the abort signal', async () => {
    const esClient = setup({ logs: logsAggregations() });
    const signal = new AbortController().signal;

    await getOtelOverview({ esClient, ...PARAMS, signal });

    // The HTTP requests are the KPI route's: the traces aren't searched here.
    expect(esClient.search).toHaveBeenCalledTimes(1);
    const indices = esClient.search.mock.calls.map(([request]) => request?.index);
    expect(indices).toEqual(['logs-*.otel-*']);
    esClient.search.mock.calls.forEach(([request, options]) => {
      expect(request?.query?.bool?.filter).toContainEqual({ term: { 'service.name': 'shop' } });
      expect(options).toEqual({ signal });
    });
  });

  it('reports the requested percentile and takes it in the logs search', async () => {
    const esClient = setup({ logs: logsAggregations() });

    const { overview } = await getOtelOverview({ esClient, ...PARAMS, percentile: 95 });

    expect(overview.percentile).toBe(95);
    const [logsRequest] = esClient.search.mock.calls[0];
    expect(JSON.stringify(logsRequest?.aggs)).toContain('"percents":[95]');
  });

  it('narrows the search with the KQL query', async () => {
    const esClient = setup({ logs: logsAggregations() });
    const kuery = { match: { 'user_agent.name': 'Chrome' } };

    await getOtelOverview({ esClient, ...PARAMS, kuery });

    esClient.search.mock.calls.forEach(([request]) => {
      expect(request?.query?.bool?.filter).toContainEqual(kuery);
    });
  });

  it('fails when a search fails, instead of reporting the metrics as zero', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockRejectedValue(new Error('search_phase_execution_exception'));

    await expect(getOtelOverview({ esClient, ...PARAMS })).rejects.toThrow(
      'search_phase_execution_exception'
    );
  });

  describe('with the session summaries', () => {
    const MINUTE = 60_000;
    const HOUR = 60 * MINUTE;
    const DAY = 24 * HOUR;
    const NOW = Date.UTC(2026, 10, 20, 12);
    // A day that ended before the summaries' checkpoint.
    const PERIOD = { ...PARAMS, start: NOW - 2 * DAY, end: NOW - DAY };
    const summaries = {
      until: NOW - 2 * MINUTE,
      lagThresholdMs: 5 * MINUTE,
      from: NOW - SESSIONS_LOOKBACK_DAYS * DAY,
      summarizedFrom: null,
    };

    // A summed vital whose `good` samples are good and the rest poor, `crossing` of its samples
    // from the sessions crossing the period's edges.
    const summedVital = (
      name: string,
      p75: number | null,
      samples: number,
      good = samples,
      crossing = 0
    ) => ({
      [`${name}_samples`]: samples,
      [`${name}_good`]: good,
      [`${name}_needs_improvement`]: 0,
      [`${name}_p75`]: p75,
      [`${name}_crossing_samples`]: crossing,
    });

    /** The summaries' ES|QL answer: one row of columns and values. */
    const sessionsResult = (sessions: number, lcpCrossing = 0) => {
      const row = {
        recorded_sessions: sessions,
        ...summedVital('lcp', 2100, 100, 100, lcpCrossing),
        ...summedVital('inp', 150, 4, 2),
        ...summedVital('cls', 0.05, 9),
        ...summedVital('fcp', 900, 10),
        ...summedVital('ttfb', null, 0),
      };
      return {
        columns: Object.keys(row).map((name) => ({ name, type: 'double' })),
        values: [Object.values(row)],
      };
    };

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    /** The summaries answer the ES|QL query, and the logs the search. */
    const setupWithSessions = (sessions: unknown) => {
      const esClient = setup({ logs: logsAggregations({ vitals: { lcp: vital(3000, 5) } }) });
      esClient.esql.query.mockResolvedValue(sessions as never);
      return esClient;
    };

    it('reads the web vitals from the summaries and leaves them out of the logs search', async () => {
      const esClient = setupWithSessions(sessionsResult(3));

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp).toEqual({ p75Ms: 2100, sampleCount: 100, ratings: ALL_GOOD });
      expect(overview.webVitals.inp).toEqual({
        p75Ms: 150,
        sampleCount: 4,
        ratings: { good: 0.5, needsImprovement: 0, poor: 0.5 },
      });
      expect(overview.webVitals.cls).toEqual({ p75: 0.05, sampleCount: 9, ratings: ALL_GOOD });
      expect(overview.webVitals.ttfb).toEqual(NO_VITAL);
      const [[{ query, filter }]] = esClient.esql.query.mock.calls;
      expect(query).toContain('FROM digital-experience-sessions-browser-*');
      // The sessions' histograms merge, cast for ES|QL's PERCENTILE.
      expect(query).toContain('lcp_p75 = PERCENTILE(web_vital_histograms.lcp::tdigest, 75)');
      expect(JSON.stringify(filter)).toContain('{"term":{"service.name":"shop"}}');
      const [[logsRequest]] = esClient.search.mock.calls;
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).not.toContain('lcp');
    });

    it('reads the web vitals from the logs when the sessions crossing its edges hold more than 2% of a vital', async () => {
      // 3 of the 100 LCP samples.
      const esClient = setupWithSessions(sessionsResult(3, 3));

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
      const [[{ query }]] = esClient.esql.query.mock.calls;
      expect(query).toContain(
        'lcp_crossing_samples = SUM(web_vital_samples.lcp.count) WHERE is_crossing'
      );
      const [[logsRequest]] = esClient.search.mock.calls;
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).toContain('lcp');
    });

    it('reads the web vitals from the logs when the period has no session', async () => {
      const esClient = setupWithSessions(sessionsResult(0));

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
      const [[logsRequest]] = esClient.search.mock.calls;
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).toContain('lcp');
    });

    it('reads the web vitals from the logs when the user cannot read the summaries', async () => {
      const esClient = setupWithSessions(undefined);
      esClient.esql.query.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 403,
          body: { error: { type: 'security_exception', reason: 'unauthorized' } },
          headers: {},
          meta: {} as never,
          warnings: [],
        })
      );

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
    });

    it.each([
      ['a KQL query', { kuery: { term: { 'user.id': 'u-1' } } }],
      ['a page filter', { filters: { pageUrl: [{ value: '/cart', exclude: false }] } }],
      ['a range shorter than 6 hours', { start: NOW - 2 * DAY, end: NOW - 2 * DAY + 5 * HOUR }],
      [
        'summaries that lag more than 1% of a range up to now',
        { start: NOW - DAY, end: NOW, summaries: { ...summaries, until: NOW - 20 * MINUTE } },
      ],
      ['summaries that are not there or are rebuilt', { summaries: null }],
    ])('reads the web vitals from the logs alone with %s', async (_name, narrowing) => {
      const esClient = setup({ logs: logsAggregations({ vitals: { lcp: vital(3000, 5) } }) });

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries, ...narrowing });

      expect(esClient.esql.query).not.toHaveBeenCalled();
      expect(esClient.search).toHaveBeenCalledTimes(1);
      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
    });
  });
});
