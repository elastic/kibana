/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { CORE_WEB_VITALS } from '../../../../common/core_web_vitals';
import { getHistogramInterval } from '../../../../common/histogram';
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
  loadTimePercentileMs: number | null,
  /** The sessions that started in the bucket by rating, as only the sessions trend has them. */
  experience?: { good: number; tolerating: number; frustrated: number }
) => ({
  key: timestamp,
  doc_count: pageLoads,
  // Sessions recorded in full: a page load stands for one.
  weight: { value: pageLoads },
  loadTime: {
    values: loadTimePercentileMs === null ? [] : [{ key: 75, value: loadTimePercentileMs }],
  },
  ...(experience && {
    experience: {
      buckets: {
        good: { doc_count: experience.good, weight: { value: experience.good } },
        tolerating: { doc_count: experience.tolerating, weight: { value: experience.tolerating } },
        frustrated: { doc_count: experience.frustrated, weight: { value: experience.frustrated } },
      },
    },
  }),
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
  apdexThreshold: { thresholdMs: 3000, isDefault: true },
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
        apdexThreshold: { thresholdMs: 3000, isDefault: true },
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
      { timestamp: 1000, pageLoads: 2, loadTimePercentileMs: 1500.5, experienceScore: null },
      { timestamp: 2000, pageLoads: 0, loadTimePercentileMs: null, experienceScore: null },
      { timestamp: 3000, pageLoads: 1, loadTimePercentileMs: 0, experienceScore: null },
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
        apdexThreshold: { thresholdMs: 3000, isDefault: true },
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

    const summedVital = (p75: number | null, samples: number, good = samples) => ({
      samples: { value: samples },
      good: { value: good },
      needsImprovement: { value: 0 },
      p75: { values: [{ key: 75, value: p75 }] },
    });

    const sessionsResult = (sessions: number, lcpCrossing = 0) => ({
      hits: { total: { value: sessions } },
      aggregations: {
        lcp: summedVital(2100, 100),
        inp: summedVital(150, 4, 2),
        cls: summedVital(0.05, 9),
        fcp: summedVital(900, 10),
        ttfb: summedVital(null, 0),
        crossing: {
          lcp: { value: lcpCrossing },
          inp: { value: 0 },
          cls: { value: 0 },
          fcp: { value: 0 },
          ttfb: { value: 0 },
        },
      },
    });

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    const setupWithSessions = (sessions?: ReturnType<typeof sessionsResult>) => {
      const esClient = setup({ logs: logsAggregations({ vitals: { lcp: vital(3000, 5) } }) });
      if (sessions) {
        esClient.search.mockResolvedValueOnce(sessions as never);
      }
      return esClient;
    };

    describe('historical trends', () => {
      const start = Date.UTC(2026, 7, 20, 4);
      const end = start + 4 * DAY - 1;
      const history = {
        ...PERIOD,
        start,
        end,
        histogram: { interval: { value: 1, unit: 'd' as const }, timeZone: 'America/New_York' },
        summaries: { ...summaries, summarizedFrom: start },
        filters: { browser: [{ value: 'Firefox', exclude: false }] },
      };

      const withTrend = (
        raw: ReturnType<typeof trendBucket>[] = [],
        { incoming = 1, width = DAY, vitals = sessionsResult(300) } = {}
      ) => {
        const esClient = setup({ logs: logsAggregations({ trend: raw }) });
        esClient.search.mockResolvedValueOnce(vitals as never);
        esClient.search.mockResolvedValueOnce({
          aggregations: {
            before: { weight: { value: incoming } },
            started: {
              doc_count: 300,
              loadTime: { values: [{ key: 95, value: 700 }] },
              trend: {
                buckets: [
                  trendBucket(start, 100, 800, { good: 8, tolerating: 2, frustrated: 0 }),
                  trendBucket(start + width, 100, 900, { good: 0, tolerating: 0, frustrated: 4 }),
                  trendBucket(start + 2 * width, 1000, null),
                  trendBucket(start + 3 * width, 0, null),
                ],
              },
            },
            ended: {
              trend: {
                buckets: [
                  trendBucket(start, 99 + incoming, null),
                  trendBucket(start + width, 96, null),
                  trendBucket(start + 2 * width, 1005, null),
                  trendBucket(start + 3 * width, 0, null),
                ],
              },
            },
          },
        } as never);
        return esClient;
      };

      const pickerResponse = {
        aggregations: {
          environments: terms('production'),
          browser: {
            values: {
              buckets: [{ key: 'Safari', loads: { value: 42 }, crossing: { loads: { value: 0 } } }],
            },
          },
        },
      };

      it('starts vitals, trend and picker searches together before reading events', async () => {
        const esClient = withTrend();
        const response = getOtelOverview({ esClient, ...history });
        const started = esClient.search.mock.calls.map(([request]) => request?.index);
        await response;

        expect(started).toEqual([
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.browserSessions,
        ]);
      });

      it('reads the page loads from events but keeps the Session Apdex when crossing sessions invalidate the vitals', async () => {
        const esClient = withTrend([trendBucket(start, 5, 400)], {
          vitals: sessionsResult(300, 3),
        });
        const { overview } = await getOtelOverview({ esClient, ...history });

        expect(overview.trendFromSummaries).toBeUndefined();
        expect(overview.trend).toEqual([
          // (8 + 2 / 2) / 10
          { timestamp: start, pageLoads: 5, loadTimePercentileMs: 400, experienceScore: 0.9 },
        ]);
        const [logsRequest] = esClient.search.mock.calls[3];
        const metrics = logsRequest?.aggs?.inEnvironment?.aggs;
        expect(metrics).toHaveProperty('lcp');
        expect(JSON.stringify(metrics?.pageLoads?.filter)).not.toContain('@timestamp');
      });

      it("scores the trend on this cluster's reach when the view reads no summaries, as with remote clusters", async () => {
        const esClient = setup({ logs: logsAggregations({ trend: [trendBucket(start, 5, 400)] }) });
        esClient.search.mockResolvedValueOnce({
          aggregations: {
            before: { weight: { value: 0 } },
            started: {
              doc_count: 10,
              loadTime: { values: [] },
              trend: {
                buckets: [trendBucket(start, 10, null, { good: 8, tolerating: 2, frustrated: 0 })],
              },
            },
            // Each started bucket has its ended one, which the sessions trend reads alongside.
            ended: { trend: { buckets: [trendBucket(start, 10, null)] } },
          },
        } as never);

        const { overview } = await getOtelOverview({
          esClient,
          ...history,
          summaries: null,
          scoredSummaries: history.summaries,
        });

        // The page loads come from the events, the Session Apdex from this cluster's summaries.
        expect(overview.trendFromSummaries).toBeUndefined();
        expect(overview.trend).toEqual([
          { timestamp: start, pageLoads: 5, loadTimePercentileMs: 400, experienceScore: 0.9 },
        ]);
        expect(esClient.search.mock.calls.map(([request]) => request?.index)).toEqual([
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.logs,
        ]);
      });

      it('uses retained picker options alongside page URLs from events', async () => {
        const esClient = withTrend();
        esClient.search.mockResolvedValueOnce(pickerResponse as never);
        esClient.search.mockResolvedValueOnce({
          aggregations: { ...logsAggregations(), pageUrlOptions: filterValues(['/shop', 10]) },
        } as never);
        const { environments, filters } = await getOtelOverview({ esClient, ...history });

        expect(environments).toEqual(['production']);
        expect(filters.browser).toEqual([{ key: 'Safari', count: 42 }]);
        expect(filters.pageUrl).toEqual([{ key: '/shop', count: 10 }]);
        const logs = esClient.search.mock.calls.find(
          ([request]) => request?.index === LOCAL_INDICES.logs
        );
        expect(logs?.[0]?.aggs).toHaveProperty('pageUrlOptions');
        expect(logs?.[0]?.aggs).not.toHaveProperty('browserOptions');
      });

      it('merges the requested histogram percentile and reads only risky or missing buckets from events', async () => {
        const esClient = withTrend([
          trendBucket(start + DAY, 96, 600),
          trendBucket(start + 3 * DAY, 4, 500),
        ]);
        const { overview } = await getOtelOverview({
          esClient,
          ...history,
          percentile: 95,
        });
        expect(overview.trend).toEqual([
          { timestamp: start, pageLoads: 100, loadTimePercentileMs: 800, experienceScore: 0.9 },
          // The page loads come from the events, the Session Apdex from the sessions that started.
          { timestamp: start + DAY, pageLoads: 96, loadTimePercentileMs: 600, experienceScore: 0 },
          {
            timestamp: start + 2 * DAY,
            pageLoads: 1000,
            loadTimePercentileMs: null,
            experienceScore: null,
          },
          {
            timestamp: start + 3 * DAY,
            pageLoads: 4,
            loadTimePercentileMs: 500,
            experienceScore: null,
          },
        ]);
        expect(overview.pageLoads.count).toBe(1200);
        expect(overview.trendFromSummaries).toBe(true);
        expect(overview.loadTime.percentileMs).toBe(700);
        const [[vitalsRequest], [sessionsRequest], [pickerRequest], [logsRequest]] =
          esClient.search.mock.calls;
        expect(pickerRequest?.index).toBe(LOCAL_INDICES.browserSessions);
        expect(vitalsRequest?.query).toEqual(sessionsRequest?.query);
        expect(sessionsRequest).toMatchObject({
          index: LOCAL_INDICES.browserSessions,
          allow_partial_search_results: false,
          aggs: {
            started: {
              aggs: {
                trend: {
                  date_histogram: {
                    field: 'start_time',
                    time_zone: 'America/New_York',
                    calendar_interval: '1d',
                  },
                  aggs: {
                    loadTime: { percentiles: { field: 'load_time.histogram', percents: [95] } },
                    weight: {
                      sum: {
                        field: 'page_load_count',
                        script: { params: { rate: 'session.sampling_rate' } },
                      },
                    },
                  },
                },
              },
            },
          },
        });
        expect(JSON.stringify(sessionsRequest?.query)).toContain('Firefox');
        expect(logsRequest?.aggs?.inEnvironment?.aggs?.pageLoads?.filter).toMatchObject({
          bool: {
            filter: expect.arrayContaining([
              {
                bool: {
                  should: [
                    { range: { '@timestamp': { gte: start + DAY, lt: start + 2 * DAY } } },
                    { range: { '@timestamp': { gte: start + 3 * DAY, lt: end + 1 } } },
                  ],
                },
              },
            ]),
          },
        });
      });

      it('includes sessions already open at the start when bounding incoming page loads', async () => {
        const esClient = withTrend([trendBucket(start, 105, 610)], { incoming: 6 });
        const { overview } = await getOtelOverview({ esClient, ...history });
        expect(overview.trend[0]).toMatchObject({ pageLoads: 105, loadTimePercentileMs: 610 });
      });

      it('keeps the estimate when the raw events have expired or only partly remain', async () => {
        for (const count of [0, 12]) {
          const esClient = withTrend([trendBucket(start + DAY, count, null)]);
          const { overview } = await getOtelOverview({ esClient, ...history });
          expect(overview.trend[1]).toMatchObject({ pageLoads: 100, loadTimePercentileMs: 900 });
        }
      });

      it('accepts 12-hour buckets and reads the unsummarized tail from events', async () => {
        const width = 12 * HOUR;
        const esClient = withTrend([trendBucket(start + 2 * width, 1010, 200)], { width });
        const { overview } = await getOtelOverview({
          esClient,
          ...history,
          histogram: { interval: { value: 43200, unit: 's' }, timeZone: 'America/New_York' },
          summaries: { ...history.summaries, until: start + 3 * width - MINUTE },
          end: start + 3 * width,
        });
        expect(overview.trend[2]).toMatchObject({ pageLoads: 1010, loadTimePercentileMs: 200 });
      });

      it.each([
        ['small buckets', { histogram: PERIOD.histogram }],
        ['unknown retention', { summaries }],
        ['partial coverage', { summaries: { ...history.summaries, summarizedFrom: start + 1 } }],
        ['excess lag', { summaries: { ...history.summaries, until: end - DAY } }],
        ['a page filter', { filters: { pageContains: [{ value: '/shop', exclude: false }] } }],
        ['KQL', { kuery: { term: { 'user.id': 'me' } } }],
      ])('uses only events with %s', async (_reason, override) => {
        const esClient = setupWithSessions();
        const result = await getOtelOverview({ esClient, ...history, ...override });
        expect(esClient.esql.query).not.toHaveBeenCalled();
        expect(esClient.search).toHaveBeenCalledTimes(1);
        expect(esClient.search.mock.calls[0][0]?.index).toBe(LOCAL_INDICES.logs);
        expect(result.overview.trendFromSummaries).toBeUndefined();
      });

      it('still offers other browsers when the selected one has no sessions', async () => {
        const esClient = setupWithSessions(sessionsResult(0));
        esClient.search.mockResolvedValueOnce({
          aggregations: { started: { doc_count: 0 } },
        } as never);
        esClient.search.mockResolvedValueOnce(pickerResponse as never);
        const result = await getOtelOverview({
          esClient,
          ...history,
          end: NOW,
          histogram: { interval: getHistogramInterval(start, NOW), timeZone: 'UTC' },
        });
        expect(esClient.search.mock.calls.map(([request]) => request?.index)).toEqual([
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.browserSessions,
          LOCAL_INDICES.logs,
        ]);
        expect(result.filters.browser).toEqual([{ key: 'Safari', count: 42 }]);
        expect(result.overview.trendFromSummaries).toBeUndefined();
      });
    });

    it('reads the web vitals from the summaries and leaves them out of the logs search', async () => {
      const esClient = setupWithSessions(sessionsResult(3, 2));
      const { signal } = new AbortController();

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries, signal });

      expect(overview.webVitals.lcp).toEqual({ p75Ms: 2100, sampleCount: 100, ratings: ALL_GOOD });
      expect(overview.webVitals.inp).toEqual({
        p75Ms: 150,
        sampleCount: 4,
        ratings: { good: 0.5, needsImprovement: 0, poor: 0.5 },
      });
      expect(overview.webVitals.cls).toEqual({ p75: 0.05, sampleCount: 9, ratings: ALL_GOOD });
      expect(overview.webVitals.ttfb).toEqual(NO_VITAL);
      expect(esClient.esql.query).not.toHaveBeenCalled();
      const [[request, options], [logsRequest]] = esClient.search.mock.calls;
      expect(options?.signal).toBe(signal);
      expect(request).toMatchObject({
        index: LOCAL_INDICES.browserSessions,
        size: 0,
        track_total_hits: 1,
        allow_partial_search_results: false,
        query: { bool: { filter: expect.arrayContaining([{ term: { 'service.name': 'shop' } }]) } },
      });
      for (const name of CORE_WEB_VITALS) {
        expect(request?.aggs?.[name]?.aggs).toEqual({
          samples: { sum: { field: `web_vital_samples.${name}.count` } },
          good: { sum: { field: `web_vital_samples.${name}.good` } },
          needsImprovement: { sum: { field: `web_vital_samples.${name}.needs_improvement` } },
          p75: {
            percentiles: { field: `web_vital_histograms.${name}`, percents: [75], keyed: false },
          },
        });
        expect(request?.aggs?.crossing?.aggs?.[name]).toEqual({
          sum: { field: `web_vital_samples.${name}.count` },
        });
      }
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).not.toContain('lcp');
    });

    it('reads the web vitals from the logs when the sessions crossing its edges hold more than 2% of a vital', async () => {
      // 3 of the 100 LCP samples.
      const esClient = setupWithSessions(sessionsResult(3, 3));

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
      const [[request], [logsRequest]] = esClient.search.mock.calls;
      expect(request?.aggs?.crossing?.filter).toEqual({
        bool: {
          should: [
            { range: { start_time: { lt: PERIOD.start } } },
            { range: { end_time: { gt: PERIOD.end } } },
          ],
          minimum_should_match: 1,
        },
      });
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).toContain('lcp');
    });

    it('falls back to logs when the summaries index disappears after the coverage check', async () => {
      const esClient = setupWithSessions();
      esClient.search.mockResolvedValueOnce({ hits: { total: 0 } } as never);

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(esClient.esql.query).not.toHaveBeenCalled();
      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
    });

    it('reads the web vitals from the logs when the period has no session', async () => {
      const esClient = setupWithSessions(sessionsResult(0));

      const { overview } = await getOtelOverview({ esClient, ...PERIOD, summaries });

      expect(overview.webVitals.lcp.p75Ms).toBe(3000);
      const [, [logsRequest]] = esClient.search.mock.calls;
      expect(Object.keys(logsRequest?.aggs?.inEnvironment?.aggs ?? {})).toContain('lcp');
    });

    it('propagates failures other than missing read access', async () => {
      const esClient = setupWithSessions();
      esClient.search.mockRejectedValueOnce(new Error('shard failed'));
      await expect(getOtelOverview({ esClient, ...PERIOD, summaries })).rejects.toThrow(
        'shard failed'
      );
      expect(esClient.search).toHaveBeenCalledTimes(1);
    });

    it('reads the web vitals from the logs when the user cannot read the summaries', async () => {
      const esClient = setupWithSessions();
      esClient.search.mockRejectedValueOnce(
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
