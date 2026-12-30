/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MOBILE_FRUSTRATED_CONDITION,
  MOBILE_TOLERATING_CONDITION,
  mobileExperienceAggregation,
  mobileExperienceQuery,
  toExperienceCounts,
  toExperienceSamples,
  webExperienceAggregation,
  webExperienceQuery,
} from './experience_rating';
import { experienceScore } from '../../../common/experience_score';
import { summaryWeightSum } from '../otel/session_weight';

const frustratedClauses = {
  bool: {
    should: [
      { range: { js_error_count: { gte: 1 } } },
      { range: { rage_click_count: { gte: 1 } } },
      { range: { dead_click_count: { gte: 1 } } },
      { range: { 'load_time.p75': { gt: 12000 } } },
      { range: { 'web_vitals.lcp': { gt: Math.fround(4000) } } },
      { range: { 'web_vitals.inp': { gt: Math.fround(500) } } },
      { range: { 'web_vitals.cls': { gt: Math.fround(0.25) } } },
    ],
    minimum_should_match: 1,
  },
};

const toleratingClauses = {
  bool: {
    should: [
      { range: { 'load_time.p75': { gt: 3000 } } },
      { range: { 'web_vitals.lcp': { gt: Math.fround(2500) } } },
      { range: { 'web_vitals.inp': { gt: Math.fround(200) } } },
      { range: { 'web_vitals.cls': { gt: Math.fround(0.1) } } },
      { range: { http_failed_request_count: { gte: 1 } } },
    ],
    minimum_should_match: 1,
  },
};

describe('webExperienceQuery', () => {
  it('matches any frustrating condition for frustrated', () => {
    expect(webExperienceQuery('frustrated', 3000)).toEqual(frustratedClauses);
  });

  it('matches any tolerating condition and not frustrated for tolerating', () => {
    expect(webExperienceQuery('tolerating', 3000)).toEqual({
      bool: { filter: [toleratingClauses], must_not: [frustratedClauses] },
    });
  });

  it('matches neither frustrated nor tolerating for good', () => {
    expect(webExperienceQuery('good', 3000)).toEqual({
      bool: { must_not: [frustratedClauses, toleratingClauses] },
    });
  });

  it('uses the application threshold', () => {
    expect(JSON.stringify(webExperienceQuery('frustrated', 2000))).toContain(
      '"load_time.p75":{"gt":8000}'
    );
    expect(JSON.stringify(webExperienceQuery('tolerating', 2000))).toContain(
      '"load_time.p75":{"gt":2000}'
    );
  });
});

describe('webExperienceAggregation', () => {
  it('has a filter per rating, the same as webExperienceQuery, each with the weighted sessions', () => {
    expect(webExperienceAggregation(3000)).toEqual({
      filters: {
        filters: {
          good: webExperienceQuery('good', 3000),
          tolerating: webExperienceQuery('tolerating', 3000),
          frustrated: webExperienceQuery('frustrated', 3000),
        },
      },
      aggs: { weight: summaryWeightSum() },
    });
  });
});

const bucket = (doc_count: number, weight: number) => ({ doc_count, weight: { value: weight } });

describe('toExperienceCounts', () => {
  it('reads the summed weights of each rating, not rounded', () => {
    expect(
      toExperienceCounts({
        buckets: {
          good: bucket(55, 550.5),
          tolerating: bucket(10, 10),
          frustrated: bucket(35, 35),
        },
      })
    ).toEqual({ good: 550.5, tolerating: 10, frustrated: 35 });
  });

  it('has no session without the aggregation', () => {
    expect(toExperienceCounts(undefined)).toEqual({ good: 0, tolerating: 0, frustrated: 0 });
  });

  it('weights each session by its rate: 0.1 and 1 give 0.891, not 0.625', () => {
    // Prod: 1,000 sessions at 10% (100 recorded: 95 good, 5 frustrated, score 0.95), each standing
    // for 10; staging: 100 sessions at 100% (30 good, 70 frustrated, score 0.30).
    const aggregation = {
      buckets: {
        good: bucket(125, 95 * 10 + 30),
        tolerating: bucket(0, 0),
        frustrated: bucket(75, 5 * 10 + 70),
      },
    };
    expect(experienceScore(toExperienceCounts(aggregation))).toBeCloseTo(980 / 1100, 3);
    expect(experienceScore(toExperienceCounts(aggregation))).toBeCloseTo(0.891, 3);
    expect(toExperienceSamples(aggregation)).toBe(200);
    // The unweighted recorded counts would give 0.625.
    expect(experienceScore({ good: 125, tolerating: 0, frustrated: 75 })).toBeCloseTo(0.625, 3);
  });
});

describe('toExperienceSamples', () => {
  it('sums the recorded sessions of the three buckets', () => {
    expect(
      toExperienceSamples({
        buckets: { good: bucket(10, 100), tolerating: bucket(5, 50), frustrated: bucket(3, 30) },
      })
    ).toBe(18);
  });

  it('has none without the aggregation', () => {
    expect(toExperienceSamples(undefined)).toBe(0);
  });
});

describe('mobile conditions', () => {
  it('is frustrated by a crash, a perceived ANR or a hang', () => {
    expect(MOBILE_FRUSTRATED_CONDITION).toBe(
      '(native_crash_count > 0 OR perceived_anr_count > 0 OR hang_count > 0)'
    );
  });

  it('is tolerating by a non-crash exception, a failed request or a slow cold start', () => {
    expect(MOBILE_TOLERATING_CONDITION).toContain('exception_count > native_crash_count');
    expect(MOBILE_TOLERATING_CONDITION).toContain('http_failed_request_count > 0');
    expect(MOBILE_TOLERATING_CONDITION).toContain(
      '(app_start.cold.count > 0 AND TO_DOUBLE(app_start.cold.sum_ms) / app_start.cold.count > 5000)'
    );
  });

  it('keeps tolerating apart from frustrated', () => {
    expect(MOBILE_TOLERATING_CONDITION).toContain(`AND NOT ${MOBILE_FRUSTRATED_CONDITION}`);
  });
});

describe('mobileExperienceQuery', () => {
  const frustrated = {
    bool: {
      should: [
        { range: { native_crash_count: { gte: 1 } } },
        { range: { perceived_anr_count: { gte: 1 } } },
        { range: { hang_count: { gte: 1 } } },
      ],
      minimum_should_match: 1,
    },
  };

  it('finds the frustrated sessions by a crash, a perceived ANR or a hang', () => {
    expect(mobileExperienceQuery('frustrated')).toEqual(frustrated);
  });

  it('finds the tolerating sessions by what the rule says, without the frustrated ones', () => {
    const query = mobileExperienceQuery('tolerating');
    expect(query).toEqual({
      bool: { filter: [expect.anything()], must_not: [frustrated] },
    });
    const signals = JSON.stringify(query);
    // Exceptions beyond the crashes, and the cold start average, compare fields of the session.
    expect(signals).toContain("doc['exception_count'].value > doc['native_crash_count'].value");
    expect(signals).toContain('"http_failed_request_count":{"gte":1}');
    expect(signals).toContain('params.limit');
    expect(signals).toContain('"limit":5000');
  });

  it('finds the good sessions as the ones with neither', () => {
    const { bool } = mobileExperienceQuery('good') as { bool: { must_not: unknown[] } };
    expect(bool.must_not).toHaveLength(2);
    expect(bool.must_not[0]).toEqual(frustrated);
  });

  it('counts the sessions of every rating in one aggregation', () => {
    const { filters } = mobileExperienceAggregation();
    expect(Object.keys(filters.filters)).toEqual(['good', 'tolerating', 'frustrated']);
    expect(filters.filters.frustrated).toEqual(frustrated);
  });
});
