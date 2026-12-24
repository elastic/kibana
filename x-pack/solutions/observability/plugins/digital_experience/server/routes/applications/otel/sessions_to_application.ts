/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { experienceScore } from '../../../../common/experience_score';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import type { ApdexThreshold } from '../../../../common/apdex';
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
import type { SessionsAggregations, SessionsBucket } from './sessions_search_responses';

/**
 * One application from its sessions bucket, with the p75 of its vitals from `sessionsVitalsSearch`,
 * which has none when the application is missing there, and its Session Apdex at its T, `null`
 * when it can't be scored.
 */
export const toSessionsApplication = (
  bucket: SessionsBucket,
  p75s: Partial<Record<CoreWebVital, PercentilesAggregation>> | undefined,
  rated: {
    threshold: ApdexThreshold;
    /** The ratings at a saved T, from `savedExperienceSearch`; the bucket's own at the default. */
    savedRatings?: ExperienceAggregation;
  } | null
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
  const ratings = rated?.threshold.isDefault ? experience : rated?.savedRatings;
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
    experience: rated && {
      score: experienceScore(experienceCounts),
      counts: experienceCounts,
      samples: toExperienceSamples(ratings),
      ...rated.threshold,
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
