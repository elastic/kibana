/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { DEFAULT_APDEX_THRESHOLD_MS } from '../../../../common/apdex';
import { CORE_WEB_VITAL, CORE_WEB_VITALS } from '../../../../common/core_web_vitals';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import { SESSION_SAMPLING_RATE } from '../../../../common/session_sampling';
import { webExperienceAggregation } from '../../../lib/helpers/experience_rating';
import { p75Of } from '../../../lib/helpers/aggregations';
import {
  sessionWeightRuntimeMappings,
  sessionWeightSum,
  summaryWeightSum,
} from '../../../lib/otel/session_weight';
import { environmentFilter, environmentNotDefinedFilter } from '../../../lib/helpers/environment';
import { dateHistogram, type HistogramParams } from '../../../lib/helpers/time_series';
import { MAX_ENVIRONMENTS } from '../../../lib/constants';
import { summedVitalAggs } from '../../../lib/helpers/web_vitals';
import { sessionOverlapFilters } from '../../../lib/helpers/session_overlap';
import { MAX_APPLICATIONS_PER_SOURCE, MAX_ENVIRONMENTS_PER_APPLICATION } from '../constants';

export interface SearchParams {
  start: number;
  end: number;
  /** Only this environment's data when set. */
  environment?: string;
  histogram: HistogramParams;
  /** The index expressions the summaries are read from. */
  indices: DigitalExperienceIndices;
}

const ENVIRONMENT_FIELD = 'environment';

/** The key of the experience aggregation of the applications with a saved threshold `thresholdMs`. */
export const savedExperienceAggregationKey = (thresholdMs: number): `savedExperience_${number}` =>
  `savedExperience_${thresholdMs}`;

/** Per distinct saved threshold, a bucket per listed application that saved it. */
const savedExperienceAggregations = (savedThresholds: ReadonlyMap<string, number>) => {
  const servicesByThreshold = new Map<number, string[]>();
  for (const [serviceName, thresholdMs] of savedThresholds) {
    const serviceNames = servicesByThreshold.get(thresholdMs);
    if (serviceNames) {
      serviceNames.push(serviceName);
    } else {
      servicesByThreshold.set(thresholdMs, [serviceName]);
    }
  }
  return Object.fromEntries(
    [...servicesByThreshold].map(([thresholdMs, serviceNames]) => [
      savedExperienceAggregationKey(thresholdMs),
      {
        terms: {
          field: 'service.name',
          include: serviceNames,
          size: serviceNames.length,
        },
        aggs: { experience: webExperienceAggregation(thresholdMs) },
      },
    ])
  );
};

type SessionsSearchRequest = estypes.SearchRequest & {
  index: string;
  size: number;
  track_total_hits: boolean;
};

const PAGE_LOADS = summaryWeightSum('page_load_count');

/** Both searches read the same applications: the cap keeps those with the most page loads. */
const applicationsTerms = {
  field: 'service.name',
  size: MAX_APPLICATIONS_PER_SOURCE,
  order: { pageLoads: 'desc' as const },
};

/** The sessions that overlap the time range, without hits. */
const overlappingSessions = ({
  start,
  end,
  indices,
  filters = [],
}: Pick<SearchParams, 'start' | 'end' | 'indices'> & {
  filters?: estypes.QueryDslQueryContainer[];
}): SessionsSearchRequest => ({
  index: indices.browserSessions,
  size: 0,
  track_total_hits: false,
  // Before sessions are set up there is no index: no applications, which the app explains.
  ignore_unavailable: true,
  // A shard that fails fails the search, so a failure is never shown as lower or zero metrics.
  allow_partial_search_results: false,
  query: {
    bool: {
      filter: [
        ...sessionOverlapFilters({
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
        }),
        ...filters,
      ],
    },
  },
});

/**
 * The applications' metrics, the page loads and sessions over time and the environments, from the
 * sessions index: the session summaries add up the raw events per session, so the list never
 * aggregates the raw events itself. A session that overlaps the time range counts in full in the
 * metrics, as its events can't be told apart, but the sessions themselves, and the page loads
 * charted at their start, are those that started in it, so the summary and the chart agree.
 */
export const sessionsSearch = ({
  start,
  end,
  environment,
  histogram,
  indices,
}: SearchParams): SessionsSearchRequest => {
  const startedInRange: estypes.QueryDslQueryContainer = {
    range: { start_time: { gte: new Date(start).toISOString() } },
  };

  return {
    ...overlappingSessions({ start, end, indices }),
    runtime_mappings: sessionWeightRuntimeMappings(SESSION_SAMPLING_RATE),
    aggs: {
      // Every environment for the picker, whatever the selected one.
      environments: { terms: { field: ENVIRONMENT_FIELD, size: MAX_ENVIRONMENTS } },
      environmentNotDefined: { filter: environmentNotDefinedFilter([ENVIRONMENT_FIELD]) },
      inEnvironment: {
        filter: environmentFilter([ENVIRONMENT_FIELD], environment),
        aggs: {
          applications: {
            terms: applicationsTerms,
            aggs: {
              environments: {
                terms: { field: ENVIRONMENT_FIELD, size: MAX_ENVIRONMENTS_PER_APPLICATION },
              },
              startedSessions: {
                filter: startedInRange,
                aggs: { weight: sessionWeightSum() },
              },
              pageLoads: PAGE_LOADS,
              jsErrors: summaryWeightSum('js_error_count'),
              httpRequests: summaryWeightSum('http_request_count'),
              failedHttpRequests: summaryWeightSum('http_failed_request_count'),
              lcp: summedVitalAggs(CORE_WEB_VITAL.lcp),
              inp: summedVitalAggs(CORE_WEB_VITAL.inp),
              cls: summedVitalAggs(CORE_WEB_VITAL.cls),
              fcp: summedVitalAggs(CORE_WEB_VITAL.fcp),
              ttfb: summedVitalAggs(CORE_WEB_VITAL.ttfb),
              // At the default T: an application with its own T reads `savedExperienceSearch`.
              experience: webExperienceAggregation(DEFAULT_APDEX_THRESHOLD_MS),
              lastSeen: { max: { field: 'end_time' } },
            },
          },
          // Only the sessions that started in the range are bucketed: a bucket holds them from its
          // start, so an overlapping session that started in the first bucket but before the
          // range would count as having started in it.
          startedInRange: {
            filter: startedInRange,
            aggs: {
              pageLoadsOverTime: {
                date_histogram: dateHistogram({ start, end, histogram, field: 'start_time' })
                  .date_histogram,
                aggs: { pageLoads: PAGE_LOADS },
              },
            },
          },
        },
      },
    },
  };
};

/**
 * The p75 of each vital per application: the p75 of the sessions' own p75, as a session keeps no
 * more than one. A search of its own, sent alongside `sessionsSearch`: the percentiles are half the
 * cost of the applications' metrics, and Elasticsearch runs each search on a shard in one thread,
 * so the two finish in about half the time of one.
 */
export const sessionsVitalsSearch = ({
  start,
  end,
  environment,
  indices,
}: Omit<SearchParams, 'histogram'>): SessionsSearchRequest => ({
  ...overlappingSessions({
    start,
    end,
    indices,
    filters: [environmentFilter([ENVIRONMENT_FIELD], environment)],
  }),
  aggs: {
    applications: {
      terms: applicationsTerms,
      aggs: {
        pageLoads: PAGE_LOADS,
        ...Object.fromEntries(
          CORE_WEB_VITALS.map((vital) => [vital, p75Of(`web_vitals.${vital}`)])
        ),
      },
    },
  },
});

/**
 * The session ratings of the listed applications with a saved Apdex threshold, at their own T: a
 * search after `sessionsSearch`, over only those applications, so the buckets are bounded by the
 * list and not by every setting saved in the space.
 */
export const savedExperienceSearch = (
  { start, end, environment, indices }: Omit<SearchParams, 'histogram'>,
  savedThresholds: ReadonlyMap<string, number>
): SessionsSearchRequest => ({
  ...overlappingSessions({
    start,
    end,
    indices,
    filters: [
      environmentFilter([ENVIRONMENT_FIELD], environment),
      { terms: { 'service.name': [...savedThresholds.keys()] } },
    ],
  }),
  aggs: savedExperienceAggregations(savedThresholds),
});
