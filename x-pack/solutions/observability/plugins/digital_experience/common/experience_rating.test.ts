/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileRatingInputs, WebRatingInputs } from './experience_rating';
import { mobileExperienceRating, webExperienceRating } from './experience_rating';

const T = 3000;

const clean: WebRatingInputs = {
  jsErrorCount: 0,
  rageClickCount: 0,
  deadClickCount: 0,
  failedRequestCount: 0,
  loadTimeP75Ms: 1000,
  lcp: 1000,
  inp: 100,
  cls: 0.05,
};

const noTimings: WebRatingInputs = {
  ...clean,
  loadTimeP75Ms: null,
  lcp: null,
  inp: null,
  cls: null,
};

const rate = (inputs: Partial<WebRatingInputs>, thresholdMs = T) =>
  webExperienceRating({ ...clean, ...inputs }, thresholdMs);

describe('webExperienceRating', () => {
  it('is frustrated with one rage click and nothing else wrong (E8)', () => {
    expect(rate({ rageClickCount: 1 })).toBe('frustrated');
  });

  it('is tolerating with a load p75 of 5 s at T = 3 s and nothing else wrong (E9)', () => {
    expect(rate({ loadTimeP75Ms: 5000 })).toBe('tolerating');
  });

  it('is good with good timings, and with no timings at all (E10)', () => {
    expect(rate({})).toBe('good');
    expect(webExperienceRating(noTimings, T)).toBe('good');
  });

  it('applies the application threshold to the load time', () => {
    expect(rate({ loadTimeP75Ms: 5000 }, 5000)).toBe('good');
    expect(rate({ loadTimeP75Ms: 5000 }, 1000)).toBe('frustrated');
  });

  describe.each([
    ['js errors', { jsErrorCount: 1 }],
    ['rage clicks', { rageClickCount: 1 }],
    ['dead clicks', { deadClickCount: 1 }],
    ['load p75 above 4T', { loadTimeP75Ms: 12001 }],
    ['LCP above 4 s', { lcp: 4001 }],
    ['INP above 500 ms', { inp: 501 }],
    ['CLS above 0.25', { cls: 0.26 }],
  ])('frustrated by %s', (_name, inputs) => {
    it('rates frustrated even with tolerating conditions too', () => {
      expect(rate(inputs)).toBe('frustrated');
      expect(rate({ ...inputs, failedRequestCount: 3 })).toBe('frustrated');
    });
  });

  describe.each([
    ['load p75 above T', { loadTimeP75Ms: 3001 }],
    ['LCP above 2.5 s', { lcp: 2501 }],
    ['INP above 200 ms', { inp: 201 }],
    ['CLS above 0.1', { cls: 0.11 }],
    ['failed requests', { failedRequestCount: 1 }],
  ])('tolerating by %s', (_name, inputs) => {
    it('rates tolerating', () => {
      expect(rate(inputs)).toBe('tolerating');
    });
  });

  describe('boundaries', () => {
    it('keeps a load p75 of exactly T good and exactly 4T tolerating', () => {
      expect(rate({ loadTimeP75Ms: T })).toBe('good');
      expect(rate({ loadTimeP75Ms: 4 * T })).toBe('tolerating');
    });

    it('keeps the vital limits themselves in the lower rating', () => {
      expect(rate({ lcp: 2500 })).toBe('good');
      expect(rate({ lcp: 4000 })).toBe('tolerating');
      expect(rate({ inp: 200 })).toBe('good');
      expect(rate({ inp: 500 })).toBe('tolerating');
      expect(rate({ cls: 0.25 })).toBe('tolerating');
    });

    it('keeps a CLS of 0.1 stored as a float good, and 0.25 stored as a float tolerating', () => {
      expect(rate({ cls: Math.fround(0.1) })).toBe('good');
      expect(rate({ cls: Math.fround(0.25) })).toBe('tolerating');
    });

    it('does not rate a failed request count of 0 or missing timings', () => {
      expect(rate({ failedRequestCount: 0, lcp: null, inp: null, cls: null })).toBe('good');
    });
  });
});

describe('mobileExperienceRating', () => {
  const calm: MobileRatingInputs = {
    nativeCrashCount: 0,
    perceivedAnrCount: 0,
    hangCount: 0,
    exceptionCount: 0,
    failedRequestCount: 0,
    coldStartAvgMs: null,
  };

  it('rates a session with nothing wrong in it good, with or without a cold start', () => {
    expect(mobileExperienceRating(calm)).toBe('good');
    expect(mobileExperienceRating({ ...calm, coldStartAvgMs: 900 })).toBe('good');
  });

  it.each([
    ['a native crash', { nativeCrashCount: 1, exceptionCount: 1 }],
    ['a perceived ANR', { perceivedAnrCount: 1 }],
    ['a hang', { hangCount: 1 }],
  ])('rates a session with %s frustrated, whatever else is in it', (_, signal) => {
    expect(
      mobileExperienceRating({ ...calm, failedRequestCount: 3, coldStartAvgMs: 9000, ...signal })
    ).toBe('frustrated');
  });

  it.each([
    ['an exception that is no crash', { exceptionCount: 1 }],
    ['a failed request', { failedRequestCount: 1 }],
    ['an average cold start above 5 s', { coldStartAvgMs: 5001 }],
  ])('rates a session with %s tolerating', (_, signal) => {
    expect(mobileExperienceRating({ ...calm, ...signal })).toBe('tolerating');
  });

  it('counts only the exceptions beyond the crashes, and a cold start above 5 s, not at it', () => {
    // A JavaScript crash is an exception but no native crash, so it is one beyond the crashes.
    expect(mobileExperienceRating({ ...calm, nativeCrashCount: 0, exceptionCount: 1 })).toBe(
      'tolerating'
    );
    expect(mobileExperienceRating({ ...calm, coldStartAvgMs: 5000 })).toBe('good');
  });
});
