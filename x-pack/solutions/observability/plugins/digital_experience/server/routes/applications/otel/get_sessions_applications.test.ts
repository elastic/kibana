/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { WebApplicationSummary } from '../../../../common/types/applications';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import { getSessionsApplications } from './get_sessions_applications';
import { savedExperienceAggregationKey } from './sessions_search_requests';

const sum = (value: number) => ({ value });

// `good` and `needsImprovement` of the samples are good and need improvement, the rest are poor.
const vital = (samples: number, good = samples, needsImprovement = 0) => ({
  samples: sum(samples),
  good: sum(good),
  needsImprovement: sum(needsImprovement),
});

const p75 = (value: number) => ({ values: [{ key: 75, value }] });

const SEARCH_SPAN = 'get_digital_experience_otel_applications_from_sessions';
const VITALS_SPAN = 'get_digital_experience_otel_application_vitals_from_sessions';
const SAVED_EXPERIENCE_SPAN =
  'get_digital_experience_otel_application_saved_experience_from_sessions';

const terms = (...keys: string[]) => ({ buckets: keys.map((key) => ({ key })) });

const ALL_GOOD = { good: 1, needsImprovement: 0, poor: 0 };

const application = (key: string, overrides: Record<string, unknown> = {}) => ({
  key,
  // The sessions of the application that started in the time range.
  startedSessions: { doc_count: 1, weight: sum(1) },
  environments: terms(),
  pageLoads: sum(1),
  jsErrors: sum(0),
  httpRequests: sum(0),
  failedHttpRequests: sum(0),
  lcp: vital(0),
  inp: vital(0),
  cls: vital(0),
  fcp: vital(0),
  ttfb: vital(0),
  lastSeen: { value: null },
  ...overrides,
});

/** The buckets of the page loads over time, of the sessions that started in the time range. */
const startedInRange = (buckets: unknown[] = []) => ({ pageLoadsOverTime: { buckets } });

const setup = (
  aggregations: unknown,
  vitalsAggregations: unknown = undefined,
  savedExperienceAggregations: unknown = undefined
) => {
  const search = jest.fn(async (spanName: string, _request?: unknown) => ({
    aggregations:
      spanName === VITALS_SPAN
        ? vitalsAggregations
        : spanName === SAVED_EXPERIENCE_SPAN
          ? savedExperienceAggregations
          : aggregations,
  }));
  return { tracedEsClient: { search } as unknown as TracedElasticsearchClient, search };
};

// `strict-app` saved a T of 2 s; every other application has the default.
const SAVED_THRESHOLDS = new Map([['strict-app', 2000]]);
const apdexThresholdOf = (serviceName: string) =>
  serviceName === 'strict-app'
    ? { thresholdMs: 2000, isDefault: false }
    : { thresholdMs: 3000, isDefault: true };

/** The recorded sessions of each rating, each standing for `sessionsEach` sessions (1 / rate). */
const ratings = (good: number, tolerating: number, frustrated: number, sessionsEach = 1) => ({
  buckets: {
    good: { doc_count: good, weight: { value: good * sessionsEach } },
    tolerating: { doc_count: tolerating, weight: { value: tolerating * sessionsEach } },
    frustrated: { doc_count: frustrated, weight: { value: frustrated * sessionsEach } },
  },
});

/** Summaries that reach past the time range's start. */
const SUMMARIES = { until: 10, lagThresholdMs: 1, from: 0, summarizedFrom: null };

/** As the route reads them: the saved thresholds of the listed applications only. */
const getListedThresholds = async (serviceNames: readonly string[]) =>
  Object.assign(apdexThresholdOf, {
    savedThresholds: new Map(
      [...SAVED_THRESHOLDS].filter(([serviceName]) => serviceNames.includes(serviceName))
    ),
  });

const PARAMS = {
  getApdexThresholds: getListedThresholds,
  summaries: Promise.resolve<SummariesReach | null>(SUMMARIES),
  indices: LOCAL_INDICES,
  start: 1,
  end: 2,
  histogram: { interval: { value: 1, unit: 's' as const }, timeZone: 'UTC' },
};

describe('getSessionsApplications', () => {
  it('maps the sessions buckets to application summaries, with the samples and ratings summed and the p75 of the vitals search', async () => {
    const { tracedEsClient } = setup(
      {
        environments: terms('production', 'staging'),
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: {
          applications: {
            buckets: [
              application('web', {
                startedSessions: { doc_count: 40, weight: sum(40) },
                environments: terms('production', 'canary'),
                pageLoads: sum(12),
                jsErrors: sum(3),
                httpRequests: sum(8),
                failedHttpRequests: sum(2),
                lcp: vital(10),
                inp: vital(4),
                cls: vital(9),
                fcp: vital(10),
                // Two good, one needs improvement, one poor.
                ttfb: vital(4, 2, 1),
                lastSeen: { value: Date.parse('2021-01-18T12:33:00.000Z') },
              }),
              application('no-metrics'),
            ],
          },
          startedInRange: startedInRange(),
        },
      },
      {
        applications: {
          buckets: [
            {
              key: 'web',
              lcp: p75(2412.5),
              inp: p75(180.25),
              cls: p75(0.3),
              fcp: p75(1500.5),
              ttfb: p75(950.75),
            },
            {
              key: 'no-metrics',
              lcp: { values: [] },
              inp: { values: [] },
              cls: { values: [] },
              fcp: { values: [] },
              ttfb: { values: [] },
            },
          ],
        },
      }
    );

    await expect(getSessionsApplications({ tracedEsClient, ...PARAMS })).resolves.toMatchObject({
      applications: [
        {
          serviceName: 'web',
          source: 'otel',
          environments: ['production', 'canary'],
          pageLoads: { count: 12 },
          // The sessions that started in the range, not those that overlap it.
          sessions: { count: 40 },
          webVitals: {
            lcp: { p75Ms: 2412.5, sampleCount: 10, ratings: ALL_GOOD },
            inp: { p75Ms: 180.25, sampleCount: 4, ratings: ALL_GOOD },
            cls: { p75: 0.3, sampleCount: 9, ratings: ALL_GOOD },
            fcp: { p75Ms: 1500.5, sampleCount: 10, ratings: ALL_GOOD },
            ttfb: {
              p75Ms: 950.75,
              sampleCount: 4,
              ratings: { good: 0.5, needsImprovement: 0.25, poor: 0.25 },
            },
          },
          jsErrors: { count: 3, perPageLoad: 0.25 },
          httpRequests: { count: 8, failedCount: 2, failedRatio: 0.25 },
          lastSeen: '2021-01-18T12:33:00.000Z',
        },
        {
          serviceName: 'no-metrics',
          environments: [],
          sessions: { count: 1 },
          webVitals: { lcp: { p75Ms: null, sampleCount: 0, ratings: null } },
          jsErrors: { count: 0, perPageLoad: 0 },
          httpRequests: { count: 0, failedCount: 0, failedRatio: null },
          lastSeen: null,
        },
      ],
    });
  });

  describe('experience', () => {
    const experienceOf = async (
      buckets: Array<ReturnType<typeof application>>,
      savedExperience: Record<string, unknown> = {}
    ) => {
      const { tracedEsClient } = setup(
        {
          environments: terms(),
          environmentNotDefined: { doc_count: 0 },
          inEnvironment: { applications: { buckets }, startedInRange: startedInRange() },
        },
        undefined,
        savedExperience
      );
      const { applications } = await getSessionsApplications({ tracedEsClient, ...PARAMS });
      return (applications as WebApplicationSummary[]).map(({ experience }) => experience);
    };

    it('scores 55 good, 10 tolerating and 35 frustrated sessions at T = 3 s as 0.6', async () => {
      const [experience] = await experienceOf([
        application('shop-web', { experience: ratings(55, 10, 35) }),
      ]);
      expect(experience).toEqual({
        score: expect.closeTo(0.6),
        counts: { good: 55, tolerating: 10, frustrated: 35 },
        samples: 100,
        thresholdMs: 3000,
        isDefault: true,
      });
    });

    it('scores the weighted sessions and reports the recorded ones as the samples', async () => {
      // 10 recorded sessions at a rate of 0.1 stand for 100: below the floor of recorded sessions.
      const [experience] = await experienceOf([
        application('shop-web', { experience: ratings(5, 4, 1, 10) }),
      ]);
      expect(experience).toEqual({
        score: expect.closeTo(0.7),
        counts: { good: 50, tolerating: 40, frustrated: 10 },
        samples: 10,
        thresholdMs: 3000,
        isDefault: true,
      });
    });

    it("reads the bucket of the application's own T and says it is not the default", async () => {
      expect(
        await experienceOf([application('strict-app', { experience: ratings(0, 0, 10) })], {
          [savedExperienceAggregationKey(2000)]: {
            buckets: [{ key: 'strict-app', experience: ratings(10, 0, 0) }],
          },
        })
      ).toEqual([
        {
          score: 1,
          counts: { good: 10, tolerating: 0, frustrated: 0 },
          samples: 10,
          thresholdMs: 2000,
          isDefault: false,
        },
      ]);
    });

    it('reads the saved thresholds of the listed applications only, and rates those with one at it in a search of their own', async () => {
      const { tracedEsClient, search } = setup(
        {
          environments: terms(),
          environmentNotDefined: { doc_count: 0 },
          inEnvironment: {
            applications: {
              buckets: [application('shop-web'), application('strict-app')],
            },
            startedInRange: startedInRange(),
          },
        },
        undefined,
        { [savedExperienceAggregationKey(2000)]: { buckets: [] } }
      );
      const getApdexThresholds = jest.fn(getListedThresholds);

      await getSessionsApplications({ tracedEsClient, ...PARAMS, getApdexThresholds });

      expect(getApdexThresholds).toHaveBeenCalledWith(['shop-web', 'strict-app']);
      const [, savedRequest] =
        search.mock.calls.find(([spanName]) => spanName === SAVED_EXPERIENCE_SPAN) ?? [];
      expect(savedRequest).toMatchObject({
        query: {
          bool: { filter: expect.arrayContaining([{ terms: { 'service.name': ['strict-app'] } }]) },
        },
        aggs: {
          [savedExperienceAggregationKey(2000)]: {
            terms: { field: 'service.name', include: ['strict-app'], size: 1 },
          },
        },
      });
    });

    it('sends no search of saved ratings when no listed application saved a T', async () => {
      const { tracedEsClient, search } = setup({
        environments: terms(),
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: {
          applications: { buckets: [application('shop-web')] },
          startedInRange: startedInRange(),
        },
      });
      await getSessionsApplications({ tracedEsClient, ...PARAMS });

      expect(search.mock.calls.map(([spanName]) => spanName)).not.toContain(SAVED_EXPERIENCE_SPAN);
    });

    it('has no score for an application with its own T that has no bucket in the terms', async () => {
      expect(
        await experienceOf([application('strict-app', { experience: ratings(10, 0, 0) })], {
          [savedExperienceAggregationKey(2000)]: {
            buckets: [{ key: 'other-app', experience: ratings(10, 0, 0) }],
          },
        })
      ).toEqual([
        {
          score: null,
          counts: { good: 0, tolerating: 0, frustrated: 0 },
          samples: 0,
          thresholdMs: 2000,
          isDefault: false,
        },
      ]);
    });

    it.each([
      ['no reach', null],
      ['a reach that ends at the start of the range', { ...SUMMARIES, until: PARAMS.start }],
      ['a reach that ends before the range', { ...SUMMARIES, until: 0 }],
      ['summaries that start after the range start', { ...SUMMARIES, from: PARAMS.start + 1 }],
      [
        'summaries that were backfilled after the range start',
        { ...SUMMARIES, summarizedFrom: PARAMS.start + 1 },
      ],
    ])('has no experience on any row with %s', async (_, summaries) => {
      const { tracedEsClient } = setup({
        environments: terms(),
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: {
          applications: {
            buckets: [
              application('shop-web', { experience: ratings(55, 10, 35) }),
              application('strict-app', { experience: ratings(10, 0, 0) }),
            ],
          },
          startedInRange: startedInRange(),
        },
      });

      const getApdexThresholds = jest.fn(getListedThresholds);
      const { applications } = await getSessionsApplications({
        tracedEsClient,
        ...PARAMS,
        getApdexThresholds,
        summaries: Promise.resolve(summaries),
      });

      expect((applications as WebApplicationSummary[]).map(({ experience }) => experience)).toEqual(
        [null, null]
      );
      // Nothing is rated, so no threshold is read.
      expect(getApdexThresholds).not.toHaveBeenCalled();
      // The other metrics of the rows are untouched.
      expect(applications[0]).toMatchObject({ serviceName: 'shop-web', pageLoads: { count: 1 } });
    });

    it('starts the searches without waiting for the reach of the summaries', async () => {
      const { tracedEsClient, search } = setup({
        environments: terms(),
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: { applications: { buckets: [] }, startedInRange: startedInRange() },
      });
      let resolveReach: (reach: SummariesReach) => void = () => {};
      const reach = new Promise<SummariesReach>((resolve) => {
        resolveReach = resolve;
      });

      const result = getSessionsApplications({ tracedEsClient, ...PARAMS, summaries: reach });

      expect(search).toHaveBeenCalledTimes(2);
      resolveReach(SUMMARIES);
      await result;
    });

    it('has no score without a session', async () => {
      const noSessions = {
        score: null,
        counts: { good: 0, tolerating: 0, frustrated: 0 },
        samples: 0,
        thresholdMs: 3000,
        isDefault: true,
      };
      expect(
        await experienceOf([
          application('no-sessions', { experience: ratings(0, 0, 0) }),
          application('no-bucket'),
        ])
      ).toEqual([noSessions, noSessions]);
    });
  });

  it('has no p75 for an application the vitals search did not return', async () => {
    const { tracedEsClient } = setup(
      {
        environments: terms(),
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: {
          applications: { buckets: [application('web', { lcp: vital(3) })] },
          startedInRange: startedInRange(),
        },
      },
      { applications: { buckets: [] } }
    );

    const { applications } = await getSessionsApplications({ tracedEsClient, ...PARAMS });

    expect((applications[0] as WebApplicationSummary).webVitals.lcp).toMatchObject({
      p75Ms: null,
      sampleCount: 3,
    });
  });

  it('has no ratio without page loads', async () => {
    const { tracedEsClient } = setup({
      environments: terms(),
      environmentNotDefined: { doc_count: 0 },
      inEnvironment: {
        applications: {
          buckets: [application('only-errors', { pageLoads: sum(0), jsErrors: sum(2) })],
        },
        startedInRange: startedInRange(),
      },
    });

    const { applications } = await getSessionsApplications({ tracedEsClient, ...PARAMS });

    expect((applications[0] as WebApplicationSummary).jsErrors).toEqual({
      count: 2,
      perPageLoad: null,
    });
  });

  it('lists every environment of the time range, and "Not defined" when sessions have none', async () => {
    const { tracedEsClient } = setup({
      environments: terms('production', 'staging'),
      environmentNotDefined: { doc_count: 2 },
      inEnvironment: { applications: { buckets: [] }, startedInRange: startedInRange() },
    });

    const { environments } = await getSessionsApplications({ tracedEsClient, ...PARAMS });

    expect(environments).toEqual(['production', 'staging', ENVIRONMENT_NOT_DEFINED_VALUE]);
  });

  describe('over time', () => {
    const aggregations = {
      environments: terms(),
      environmentNotDefined: { doc_count: 0 },
      inEnvironment: {
        applications: { buckets: [] },
        startedInRange: startedInRange([
          { key: 1000, doc_count: 5, pageLoads: sum(7) },
          { key: 2000, doc_count: 0, pageLoads: sum(0) },
        ]),
      },
    };

    it('charts the page loads of the sessions that started in each bucket', async () => {
      const { tracedEsClient } = setup(aggregations);

      const { pageLoadsOverTime } = await getSessionsApplications({ tracedEsClient, ...PARAMS });

      expect(pageLoadsOverTime).toEqual([
        { timestamp: 1000, count: 7 },
        { timestamp: 2000, count: 0 },
      ]);
    });

    it('counts the sessions that started in each bucket, which the buckets already count', async () => {
      const { tracedEsClient } = setup(aggregations);

      const { sessionsOverTime } = await getSessionsApplications({ tracedEsClient, ...PARAMS });

      expect(sessionsOverTime).toEqual([
        { timestamp: 1000, count: 5 },
        { timestamp: 2000, count: 0 },
      ]);
    });
  });

  it('returns nothing without aggregations, e.g. when the index does not exist', async () => {
    const { tracedEsClient } = setup(undefined);

    await expect(getSessionsApplications({ tracedEsClient, ...PARAMS })).resolves.toEqual({
      applications: [],
      environments: [],
      pageLoadsOverTime: [],
      sessionsOverTime: [],
    });
  });

  it('sends the metrics and vitals searches at once, each in a span of its own', async () => {
    let resolveSearches = () => {};
    const searchesSent = new Promise<void>((resolve) => {
      resolveSearches = resolve;
    });
    const search = jest.fn(async () => {
      if (search.mock.calls.length === 2) {
        resolveSearches();
      }
      await searchesSent;
      return { aggregations: undefined };
    });
    const tracedEsClient = { search } as unknown as TracedElasticsearchClient;

    await getSessionsApplications({ tracedEsClient, ...PARAMS, environment: 'production' });

    expect(search).toHaveBeenCalledTimes(2);
    for (const span of [SEARCH_SPAN, VITALS_SPAN]) {
      expect(search).toHaveBeenCalledWith(
        span,
        expect.objectContaining({ index: 'digital-experience-sessions-browser-*' })
      );
    }
  });
});
