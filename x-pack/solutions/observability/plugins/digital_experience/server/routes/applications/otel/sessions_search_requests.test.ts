/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { getHistogramInterval } from '../../../lib/helpers/time_series';
import { MAX_APPLICATIONS_PER_SOURCE, MAX_ENVIRONMENTS_PER_APPLICATION } from '../constants';
import { sessionOverlapFilters } from '../../../lib/helpers/session_overlap';
import type { ApdexThresholdResolver } from '../../../lib/apdex/apdex_thresholds';
import { webExperienceAggregation } from '../../../lib/helpers/experience_rating';
import { sessionsSearch, sessionsVitalsSearch } from './sessions_search_requests';

const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');
const TIME_ZONE = 'America/New_York';
const INTERVAL = getHistogramInterval(START, END);

// The part of an aggregation the tests read; the client types it too loosely to navigate.
interface Aggregation {
  filter?: unknown;
  terms?: unknown;
  date_histogram?: unknown;
  percentiles?: { field: string };
  aggs: Record<string, Aggregation>;
}

const apdexThresholdsOf = (savedThresholds: Record<string, number> = {}): ApdexThresholdResolver =>
  Object.assign(() => ({ thresholdMs: 3000, isDefault: true }), {
    savedThresholds: new Map(Object.entries(savedThresholds)),
  });

const apdexThresholdOf = apdexThresholdsOf();

const aggregationsOf = (environment?: string) =>
  sessionsSearch({
    start: START,
    end: END,
    environment,
    indices: LOCAL_INDICES,
    histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
    apdexThresholdOf,
  }).aggs as unknown as Record<string, Aggregation>;

const inEnvironment = (environment?: string) => aggregationsOf(environment).inEnvironment;

describe('sessionsSearch', () => {
  it('reads the summaries of the remote clusters of the settings too', () => {
    expect(
      sessionsSearch({
        start: START,
        end: END,
        indices: resolveIndices(['*']),
        histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
        apdexThresholdOf,
      }).index
    ).toBe('digital-experience-sessions-browser-*,*:digital-experience-sessions-browser-*');
  });

  it('reads the sessions index without hits, failing rather than returning partial results', () => {
    expect(
      sessionsSearch({
        start: START,
        end: END,
        indices: LOCAL_INDICES,
        histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
        apdexThresholdOf,
      })
    ).toMatchObject({
      index: 'digital-experience-sessions-browser-*',
      size: 0,
      track_total_hits: false,
      ignore_unavailable: true,
      allow_partial_search_results: false,
    });
  });

  it('matches the sessions that overlap the time range, as the Sessions tab does', () => {
    const range = { start: new Date(START).toISOString(), end: new Date(END).toISOString() };

    expect(
      sessionsSearch({
        start: START,
        end: END,
        indices: LOCAL_INDICES,
        histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
        apdexThresholdOf,
      }).query
    ).toEqual({
      bool: { filter: sessionOverlapFilters(range) },
    });
    expect(sessionOverlapFilters(range)).toEqual([
      { range: { start_time: { lte: range.end } } },
      { range: { end_time: { gte: range.start } } },
    ]);
  });

  it('adds up the counts the session summaries keep, per application', () => {
    const { applications } = inEnvironment().aggs;

    expect(applications.terms).toEqual({
      field: 'service.name',
      size: MAX_APPLICATIONS_PER_SOURCE,
      order: { pageLoads: 'desc' },
    });
    expect(applications.aggs).toMatchObject({
      environments: { terms: { field: 'environment', size: MAX_ENVIRONMENTS_PER_APPLICATION } },
      pageLoads: { sum: { field: 'page_load_count' } },
      jsErrors: { sum: { field: 'js_error_count' } },
      httpRequests: { sum: { field: 'http_request_count' } },
      failedHttpRequests: { sum: { field: 'http_failed_request_count' } },
      lastSeen: { max: { field: 'end_time' } },
    });
  });

  it('buckets each application at the default T, and only the saved ones at their own T', () => {
    const search = sessionsSearch({
      start: START,
      end: END,
      indices: LOCAL_INDICES,
      histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
      apdexThresholdOf: apdexThresholdsOf({ 'shop-web': 2000, docs: 2000, blog: 5000 }),
    });
    const { aggs } = (search.aggs as unknown as Record<string, Aggregation>).inEnvironment;

    // One aggregation under every application, whatever the saved thresholds.
    expect(aggs.applications.aggs.experience).toEqual(webExperienceAggregation(3000));
    expect(
      Object.keys(aggs.applications.aggs).filter((name) =>
        name.toLowerCase().includes('experience')
      )
    ).toEqual(['experience']);
    // A bucket per saved application, grouped by its threshold.
    expect(aggs.savedExperience_2000).toEqual({
      terms: { field: 'service.name', include: ['shop-web', 'docs'], size: 2 },
      aggs: { experience: webExperienceAggregation(2000) },
    });
    expect(aggs.savedExperience_5000).toEqual({
      terms: { field: 'service.name', include: ['blog'], size: 1 },
      aggs: { experience: webExperienceAggregation(5000) },
    });
  });

  it('asks for no saved experience without a saved threshold', () => {
    const { aggs } = (
      sessionsSearch({
        start: START,
        end: END,
        indices: LOCAL_INDICES,
        histogram: { interval: INTERVAL, timeZone: TIME_ZONE },
        apdexThresholdOf,
      }).aggs as unknown as Record<string, Aggregation>
    ).inEnvironment;

    expect(Object.keys(aggs).filter((name) => name.startsWith('savedExperience_'))).toEqual([]);
  });

  it('counts the sessions of each application that started in the time range', () => {
    const { startedSessions } = inEnvironment().aggs.applications.aggs;

    expect(startedSessions.filter).toEqual({
      range: { start_time: { gte: new Date(START).toISOString() } },
    });
  });

  it('adds up the samples of each vital, leaving the p75 to the vitals search', () => {
    const { aggs } = inEnvironment().aggs.applications;

    expect(aggs.lcp.aggs).toEqual({
      samples: { sum: { field: 'web_vital_samples.lcp.count' } },
      good: { sum: { field: 'web_vital_samples.lcp.good' } },
      needsImprovement: { sum: { field: 'web_vital_samples.lcp.needs_improvement' } },
    });
    for (const vital of ['inp', 'cls', 'fcp', 'ttfb']) {
      expect(aggs[vital].aggs.samples).toEqual({
        sum: { field: `web_vital_samples.${vital}.count` },
      });
    }
  });

  describe('over time', () => {
    const { startedInRange } = inEnvironment().aggs;

    it('buckets only the sessions that started in the time range', () => {
      // The bounds of a histogram limit its buckets, not the sessions in a boundary bucket, so an
      // overlapping session that started before the range in the first bucket needs a filter.
      expect(startedInRange.filter).toEqual({
        range: { start_time: { gte: new Date(START).toISOString() } },
      });
    });

    it('charts the page loads by session start, in the buckets of the time range', () => {
      const { pageLoadsOverTime } = startedInRange.aggs;

      // The latest bucket is not bounded away: sessions that started in it are in the range.
      expect(pageLoadsOverTime.date_histogram).toEqual({
        field: 'start_time',
        fixed_interval: `${INTERVAL.value}s`,
        time_zone: TIME_ZONE,
        min_doc_count: 0,
        extended_bounds: { min: START, max: END },
      });
      expect(pageLoadsOverTime.aggs).toMatchObject({
        pageLoads: {
          sum: {
            field: 'page_load_count',
            script: { params: { rate: 'session.sampling_rate' } },
          },
        },
      });
    });
  });

  describe('environment', () => {
    it('lists every environment for the picker, whatever the selected one', () => {
      const aggs = aggregationsOf('production');

      expect(aggs.environments.terms).toMatchObject({ field: 'environment', size: 100 });
      expect(aggs.environmentNotDefined.filter).toEqual({
        bool: {
          should: [
            { term: { 'service.environment': ENVIRONMENT_NOT_DEFINED_VALUE } },
            { bool: { must_not: [{ exists: { field: 'environment' } }] } },
          ],
          minimum_should_match: 1,
        },
      });
    });

    it('narrows the applications and the chart to the selected environment', () => {
      expect(inEnvironment('production').filter).toEqual({
        bool: { should: [{ term: { environment: 'production' } }], minimum_should_match: 1 },
      });
    });

    it('takes every environment without a selection', () => {
      expect(inEnvironment().filter).toEqual({ match_all: {} });
    });

    it('takes the sessions without an environment for "Not defined"', () => {
      expect(JSON.stringify(inEnvironment(ENVIRONMENT_NOT_DEFINED_VALUE).filter)).toContain(
        '"must_not":[{"exists":{"field":"environment"}}]'
      );
    });
  });
});

describe('sessionsVitalsSearch', () => {
  const range = { start: new Date(START).toISOString(), end: new Date(END).toISOString() };

  it('reads the same sessions as the metrics, failing rather than returning partial results', () => {
    expect(sessionsVitalsSearch({ start: START, end: END, indices: LOCAL_INDICES })).toMatchObject({
      index: 'digital-experience-sessions-browser-*',
      size: 0,
      track_total_hits: false,
      ignore_unavailable: true,
      allow_partial_search_results: false,
      query: { bool: { filter: [...sessionOverlapFilters(range), { match_all: {} }] } },
    });
  });

  it('narrows the sessions to the selected environment', () => {
    expect(
      sessionsVitalsSearch({
        start: START,
        end: END,
        environment: 'production',
        indices: LOCAL_INDICES,
      }).query
    ).toEqual({
      bool: {
        filter: [
          ...sessionOverlapFilters(range),
          inEnvironment('production').filter as Record<string, unknown>,
        ],
      },
    });
  });

  it('takes the p75 of the sessions p75 of each vital, for the applications the metrics list', () => {
    const { applications } = sessionsVitalsSearch({
      start: START,
      end: END,
      indices: LOCAL_INDICES,
    }).aggs as unknown as Record<string, Aggregation>;

    expect(applications.terms).toEqual(inEnvironment().aggs.applications.terms);
    expect(applications.aggs).toMatchObject({
      pageLoads: {
        sum: {
          field: 'page_load_count',
          script: { params: { rate: 'session.sampling_rate' } },
        },
      },
      lcp: { percentiles: { field: 'web_vitals.lcp', percents: [75], keyed: false } },
      inp: { percentiles: { field: 'web_vitals.inp', percents: [75], keyed: false } },
      cls: { percentiles: { field: 'web_vitals.cls', percents: [75], keyed: false } },
      fcp: { percentiles: { field: 'web_vitals.fcp', percents: [75], keyed: false } },
      ttfb: { percentiles: { field: 'web_vitals.ttfb', percents: [75], keyed: false } },
    });
  });
});
