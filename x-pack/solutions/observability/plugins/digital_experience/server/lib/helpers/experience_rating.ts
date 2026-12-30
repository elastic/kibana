/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { APDEX_TOLERATING_FACTOR } from '../../../common/apdex';
import { CORE_WEB_VITAL_THRESHOLDS } from '../../../common/core_web_vitals';
import {
  EXPERIENCE_RATINGS,
  MOBILE_TOLERATING_COLD_START_MS,
  type ExperienceRating,
} from '../../../common/experience_rating';
import type { ExperienceCounts } from '../../../common/experience_score';
import { summaryWeightSum } from '../otel/session_weight';

const atLeastOne = (field: string): QueryDslQueryContainer => ({
  range: { [field]: { gte: 1 } },
});

// Vitals are stored as floats, so the limits are compared as floats, as `getVitalRating` does.
const above = (field: string, limit: number): QueryDslQueryContainer => ({
  range: { [field]: { gt: Math.fround(limit) } },
});

const anyOf = (should: QueryDslQueryContainer[]): QueryDslQueryContainer => ({
  bool: { should, minimum_should_match: 1 },
});

const frustratedQuery = (thresholdMs: number): QueryDslQueryContainer => {
  const { lcp, inp, cls } = CORE_WEB_VITAL_THRESHOLDS;
  return anyOf([
    atLeastOne('js_error_count'),
    atLeastOne('rage_click_count'),
    atLeastOne('dead_click_count'),
    above('load_time.p75', thresholdMs * APDEX_TOLERATING_FACTOR),
    above('web_vitals.lcp', lcp.needsImprovement),
    above('web_vitals.inp', inp.needsImprovement),
    above('web_vitals.cls', cls.needsImprovement),
  ]);
};

const toleratingQuery = (thresholdMs: number): QueryDslQueryContainer => {
  const { lcp, inp, cls } = CORE_WEB_VITAL_THRESHOLDS;
  return anyOf([
    above('load_time.p75', thresholdMs),
    above('web_vitals.lcp', lcp.good),
    above('web_vitals.inp', inp.good),
    above('web_vitals.cls', cls.good),
    atLeastOne('http_failed_request_count'),
  ]);
};

/** The web session summaries with the rating, the same rule as `webExperienceRating`. */
export const webExperienceQuery = (
  rating: ExperienceRating,
  thresholdMs: number
): QueryDslQueryContainer => {
  switch (rating) {
    case 'frustrated':
      return frustratedQuery(thresholdMs);
    case 'tolerating':
      return {
        bool: {
          filter: [toleratingQuery(thresholdMs)],
          must_not: [frustratedQuery(thresholdMs)],
        },
      };
    case 'good':
      return {
        bool: { must_not: [frustratedQuery(thresholdMs), toleratingQuery(thresholdMs)] },
      };
  }
};

/**
 * A keyed `filters` aggregation with the web session summaries of each rating, each bucket with
 * the sessions it stands for (`weight`, each summary counting `1 / session.sampling_rate`).
 */
export const webExperienceAggregation = (thresholdMs: number) => ({
  filters: {
    filters: Object.fromEntries(
      EXPERIENCE_RATINGS.map((rating) => [rating, webExperienceQuery(rating, thresholdMs)])
    ) as Record<ExperienceRating, QueryDslQueryContainer>,
  },
  aggs: { weight: summaryWeightSum() },
});

/** The keyed buckets of a `webExperienceAggregation`. */
export interface ExperienceAggregation {
  buckets: Record<ExperienceRating, { doc_count: number; weight?: { value: number | null } }>;
}

/** The estimated sessions of each rating: the summed weights, not rounded. */
export const toExperienceCounts = (aggregation?: ExperienceAggregation): ExperienceCounts => ({
  good: aggregation?.buckets.good?.weight?.value ?? 0,
  tolerating: aggregation?.buckets.tolerating?.weight?.value ?? 0,
  frustrated: aggregation?.buckets.frustrated?.weight?.value ?? 0,
});

/** The recorded sessions the ratings are over, which the minimum-sample floor counts. */
export const toExperienceSamples = (aggregation?: ExperienceAggregation): number =>
  EXPERIENCE_RATINGS.reduce(
    (total, rating) => total + (aggregation?.buckets[rating]?.doc_count ?? 0),
    0
  );

const painless = (source: string, params?: Record<string, number>): QueryDslQueryContainer => ({
  script: { script: { lang: 'painless', source, ...(params ? { params } : {}) } },
});

/** A crash, a perceived ANR or a hang, as `MOBILE_FRUSTRATED_CONDITION` has it. */
const MOBILE_FRUSTRATED_QUERY = anyOf([
  atLeastOne('native_crash_count'),
  atLeastOne('perceived_anr_count'),
  atLeastOne('hang_count'),
]);

/**
 * What makes a mobile session tolerating, as `MOBILE_TOLERATING_CONDITION` has it. Two of the three
 * compare fields of the session, which a range can't: a missing field never matches, as a null
 * never does in ES|QL.
 */
const MOBILE_TOLERATING_SIGNALS = anyOf([
  painless(
    "doc['exception_count'].size() > 0 && doc['native_crash_count'].size() > 0 && " +
      "doc['exception_count'].value > doc['native_crash_count'].value"
  ),
  atLeastOne('http_failed_request_count'),
  painless(
    "doc['app_start.cold.count'].size() > 0 && doc['app_start.cold.sum_ms'].size() > 0 && " +
      "doc['app_start.cold.count'].value > 0 && " +
      "doc['app_start.cold.sum_ms'].value / doc['app_start.cold.count'].value > params.limit",
    { limit: MOBILE_TOLERATING_COLD_START_MS }
  ),
]);

/** The mobile session summaries with a rating, by the rule of `mobileExperienceRating`. */
export const mobileExperienceQuery = (rating: ExperienceRating): QueryDslQueryContainer => {
  switch (rating) {
    case 'frustrated':
      return MOBILE_FRUSTRATED_QUERY;
    case 'tolerating':
      return {
        bool: { filter: [MOBILE_TOLERATING_SIGNALS], must_not: [MOBILE_FRUSTRATED_QUERY] },
      };
    case 'good':
      return { bool: { must_not: [MOBILE_FRUSTRATED_QUERY, MOBILE_TOLERATING_SIGNALS] } };
  }
};

/** How many of the sessions in scope each rating has, as `buckets` of a `filters` aggregation. */
export const mobileExperienceAggregation = () => ({
  filters: {
    filters: Object.fromEntries(
      EXPERIENCE_RATINGS.map((rating) => [rating, mobileExperienceQuery(rating)])
    ) as Record<ExperienceRating, QueryDslQueryContainer>,
  },
});

/** A crash, a perceived ANR or a hang; the crash is the one crash-free sessions counts. */
export const MOBILE_FRUSTRATED_CONDITION =
  '(native_crash_count > 0 OR perceived_anr_count > 0 OR hang_count > 0)';

/** Tolerating and not frustrated; the cold start is the session's average, guarded against no cold start. */
export const MOBILE_TOLERATING_CONDITION =
  `((exception_count > native_crash_count OR http_failed_request_count > 0 OR ` +
  `(app_start.cold.count > 0 AND TO_DOUBLE(app_start.cold.sum_ms) / app_start.cold.count > ${MOBILE_TOLERATING_COLD_START_MS})) ` +
  `AND NOT ${MOBILE_FRUSTRATED_CONDITION})`;
