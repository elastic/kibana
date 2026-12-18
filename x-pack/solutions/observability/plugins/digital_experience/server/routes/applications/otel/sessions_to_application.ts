/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { experienceScore } from '../../../../common/experience_score';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import type { ApdexThresholdResolver } from '../../../lib/apdex/apdex_thresholds';
import {
  toExperienceCounts,
  toExperienceSamples,
  type ExperienceAggregation,
} from '../../../lib/helpers/experience_rating';
import type { CoreWebVital } from '../../../../common/core_web_vitals';
import type { TimeSeriesPoint, WebApplicationSummary } from '../../../../common/types/applications';
import {
  bucketKeys,
  ratio,
  toLastSeen,
  type PercentilesAggregation,
} from '../../../lib/helpers/aggregations';
import { toHttpRequests } from '../../../lib/helpers/http_requests';
import { toSummedVitalAggregation, toWebVitals } from '../../../lib/helpers/web_vitals';
import { savedExperienceAggregationKey } from './sessions_search_requests';
import type { SessionsAggregations, SessionsBucket } from './sessions_search_responses';

const savedRatingsCache = new WeakMap<object, Map<string, Map<string, ExperienceAggregation>>>();

/** The saved-threshold ratings by service name, indexed once per response and threshold. */
const savedRatingsOf = (
  inEnvironment: SessionsAggregations['inEnvironment'] | undefined,
  thresholdMs: number
): Map<string, ExperienceAggregation> | undefined => {
  if (!inEnvironment) {
    return undefined;
  }
  const name = savedExperienceAggregationKey(thresholdMs);
  const byName = savedRatingsCache.get(inEnvironment) ?? new Map();
  savedRatingsCache.set(inEnvironment, byName);
  const cached = byName.get(name);
  if (cached) {
    return cached;
  }
  const buckets = inEnvironment[name]?.buckets;
  if (!buckets) {
    return undefined;
  }
  const ratings = new Map(buckets.map(({ key, experience }) => [key, experience]));
  byName.set(name, ratings);
  return ratings;
};

/**
 * One application from its sessions bucket, with the p75 of its vitals from `sessionsVitalsSearch`,
 * which has none when the application is missing there.
 */
export const toSessionsApplication = (
  bucket: SessionsBucket,
  p75s: Partial<Record<CoreWebVital, PercentilesAggregation>> | undefined,
  apdexThresholdOf: ApdexThresholdResolver,
  /** Holds the session ratings of the applications with a saved threshold. */
  inEnvironment?: SessionsAggregations['inEnvironment']
): WebApplicationSummary => {
  const {
    key,
    startedSessions,
    environments,
    pageLoads,
    jsErrors,
    httpRequests,
    failedHttpRequests,
    lcp,
    inp,
    cls,
    fcp,
    ttfb,
    lastSeen,
    experience,
  } = bucket;
  const { thresholdMs, isDefault } = apdexThresholdOf(key);
  const ratings = isDefault ? experience : savedRatingsOf(inEnvironment, thresholdMs)?.get(key);
  const experienceCounts = toExperienceCounts(ratings);

  return {
    serviceName: key,
    source: APPLICATION_SOURCE.otel,
    applicationType: APPLICATION_TYPE.web,
    environments: bucketKeys(environments),
    pageLoads: { count: Math.round(pageLoads.value) },
    sessions: { count: Math.round(startedSessions.weight.value) },
    webVitals: toWebVitals({
      lcp: toSummedVitalAggregation(lcp, p75s?.lcp),
      inp: toSummedVitalAggregation(inp, p75s?.inp),
      cls: toSummedVitalAggregation(cls, p75s?.cls),
      fcp: toSummedVitalAggregation(fcp, p75s?.fcp),
      ttfb: toSummedVitalAggregation(ttfb, p75s?.ttfb),
    }),
    experience: {
      score: experienceScore(experienceCounts),
      counts: experienceCounts,
      samples: toExperienceSamples(ratings),
      thresholdMs,
      isDefault,
    },
    jsErrors: {
      count: Math.round(jsErrors.value),
      perPageLoad: ratio(jsErrors.value, pageLoads.value),
    },
    httpRequests: {
      ...toHttpRequests(Math.round(httpRequests.value), Math.round(failedHttpRequests.value)),
      failedRatio: ratio(failedHttpRequests.value, httpRequests.value),
    },
    lastSeen: toLastSeen(lastSeen.value),
  };
};

/** The page loads of the sessions that started in each bucket. */
export const toSessionsTimeSeries = (
  aggregations?: SessionsAggregations['inEnvironment']
): TimeSeriesPoint[] =>
  (aggregations?.startedInRange.pageLoadsOverTime.buckets ?? []).map(({ key, pageLoads }) => ({
    timestamp: key,
    count: Math.round(pageLoads.value),
  }));
