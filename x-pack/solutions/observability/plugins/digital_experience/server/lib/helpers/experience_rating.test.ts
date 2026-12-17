/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MOBILE_FRUSTRATED_CONDITION, webExperienceQuery } from './experience_rating';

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

describe('mobile conditions', () => {
  it('is frustrated by a crash, a perceived ANR or a hang', () => {
    expect(MOBILE_FRUSTRATED_CONDITION).toBe(
      '(native_crash_count > 0 OR perceived_anr_count > 0 OR hang_count > 0)'
    );
  });
});
