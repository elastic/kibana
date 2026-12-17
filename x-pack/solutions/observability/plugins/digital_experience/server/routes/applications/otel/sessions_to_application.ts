/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apdexSamples, apdexScore } from '../../../../common/apdex';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import type { ApdexThresholdResolver } from '../../../lib/apdex/apdex_thresholds';
import { toApdexCounts } from '../../../lib/helpers/apdex';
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
import { savedApdexAggregationKey } from './sessions_search_requests';
import type { SessionsAggregations, SessionsBucket } from './sessions_search_responses';

/**
 * One application from its sessions bucket, with the p75 of its vitals from `sessionsVitalsSearch`,
 * which has none when the application is missing there.
 */
export const toSessionsApplication = (
  bucket: SessionsBucket,
  p75s: Partial<Record<CoreWebVital, PercentilesAggregation>> | undefined,
  apdexThresholdOf: ApdexThresholdResolver,
  /** Holds the Apdex of the applications with a saved threshold. */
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
    apdex,
  } = bucket;
  const { thresholdMs, isDefault } = apdexThresholdOf(key);
  const apdexBands = isDefault
    ? apdex
    : inEnvironment?.[savedApdexAggregationKey(thresholdMs)]?.buckets[key]?.apdex;
  const apdexCounts = toApdexCounts(apdexBands);

  return {
    serviceName: key,
    source: APPLICATION_SOURCE.otel,
    applicationType: APPLICATION_TYPE.web,
    environments: bucketKeys(environments),
    pageLoads: { count: pageLoads.value },
    sessions: { count: startedSessions.doc_count },
    webVitals: toWebVitals({
      lcp: toSummedVitalAggregation(lcp, p75s?.lcp),
      inp: toSummedVitalAggregation(inp, p75s?.inp),
      cls: toSummedVitalAggregation(cls, p75s?.cls),
      fcp: toSummedVitalAggregation(fcp, p75s?.fcp),
      ttfb: toSummedVitalAggregation(ttfb, p75s?.ttfb),
    }),
    apdex: {
      score: apdexScore(apdexCounts),
      samples: apdexSamples(apdexCounts),
      thresholdMs,
      isDefault,
    },
    jsErrors: { count: jsErrors.value, perPageLoad: ratio(jsErrors.value, pageLoads.value) },
    httpRequests: toHttpRequests(httpRequests.value, failedHttpRequests.value),
    lastSeen: toLastSeen(lastSeen.value),
  };
};

/** The page loads of the sessions that started in each bucket. */
export const toSessionsTimeSeries = (
  aggregations?: SessionsAggregations['inEnvironment']
): TimeSeriesPoint[] =>
  (aggregations?.startedInRange.pageLoadsOverTime.buckets ?? []).map(({ key, pageLoads }) => ({
    timestamp: key,
    count: pageLoads.value,
  }));
