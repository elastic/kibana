/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  PAGE_MIN_VITAL_SAMPLES,
  assessCoreWebVitals,
  hasEnoughSamples,
  passingDistance,
} from './page_assessment';

const page = (overrides = {}) => ({
  lcpP75Ms: 2000,
  inpP75Ms: 150,
  clsP75: 0.05,
  lcpSamples: 100,
  inpSamples: 100,
  clsSamples: 100,
  ...overrides,
});

describe('assessCoreWebVitals', () => {
  it('passes a page whose vitals are good at the 75th percentile, up to and including each limit', () => {
    expect(assessCoreWebVitals(page())).toBe('pass');
    expect(assessCoreWebVitals(page({ lcpP75Ms: 2500, inpP75Ms: 200, clsP75: 0.1 }))).toBe('pass');
  });

  it.each([
    ['LCP', { lcpP75Ms: 2501 }],
    ['INP', { inpP75Ms: 201 }],
    ['CLS', { clsP75: 0.11 }],
  ])('fails a page whose %s is not good', (_, overrides) => {
    expect(assessCoreWebVitals(page(overrides))).toBe('fail');
  });

  it('leaves out an INP with too few measurements', () => {
    expect(
      assessCoreWebVitals(page({ inpP75Ms: 900, inpSamples: PAGE_MIN_VITAL_SAMPLES - 1 }))
    ).toBe('pass');
  });

  it('does not pass a page without LCP or CLS rated, as the Chrome UX Report needs both', () => {
    // A page reached only by route changes has no LCP
    expect(assessCoreWebVitals(page({ lcpP75Ms: null, lcpSamples: 0 }))).toBe('insufficient');
    expect(
      assessCoreWebVitals(page({ lcpP75Ms: 9000, lcpSamples: PAGE_MIN_VITAL_SAMPLES - 1 }))
    ).toBe('insufficient');
    expect(assessCoreWebVitals(page({ clsP75: null, clsSamples: 0 }))).toBe('insufficient');
  });

  it('fails a page with a rated vital that is not good, even without LCP', () => {
    expect(assessCoreWebVitals(page({ lcpP75Ms: null, lcpSamples: 0, clsP75: 0.3 }))).toBe('fail');
  });

  it('does not rate a page without a vital with enough measurements', () => {
    expect(
      assessCoreWebVitals(page({ lcpSamples: 1, inpSamples: 0, clsSamples: 2, inpP75Ms: null }))
    ).toBe('insufficient');
  });

  it('does not rate a page whose vitals are not reported, e.g. of an app without routes', () => {
    expect(
      assessCoreWebVitals({
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpSamples: null,
        inpSamples: null,
        clsSamples: null,
      })
    ).toBe('notReported');
  });
});

describe('hasEnoughSamples', () => {
  it('needs the minimum number of measurements, and known ones', () => {
    expect(hasEnoughSamples(PAGE_MIN_VITAL_SAMPLES)).toBe(true);
    expect(hasEnoughSamples(PAGE_MIN_VITAL_SAMPLES - 1)).toBe(false);
    expect(hasEnoughSamples(null)).toBe(false);
  });
});

describe('passingDistance', () => {
  it('is the worst rated vital over its good limit: above 1 fails', () => {
    // LCP 3 s over 2.5 s is further from passing than INP 220 ms over 200 ms
    expect(passingDistance(page({ lcpP75Ms: 3000, inpP75Ms: 220 }))).toBeCloseTo(1.2);
    expect(passingDistance(page({ lcpP75Ms: 2000, inpP75Ms: 100, clsP75: 0.05 }))).toBeCloseTo(0.8);
  });

  it('leaves out a vital with too few measurements', () => {
    expect(
      passingDistance(page({ lcpP75Ms: 2000, inpP75Ms: 900, inpSamples: 1, clsP75: 0.05 }))
    ).toBeCloseTo(0.8);
  });

  it('ranks a page that cannot be rated below every rated one', () => {
    expect(passingDistance(page({ lcpSamples: 1, inpSamples: 1, clsSamples: 1 }))).toBe(-1);
    expect(
      passingDistance({
        lcpP75Ms: null,
        inpP75Ms: null,
        clsP75: null,
        lcpSamples: null,
        inpSamples: null,
        clsSamples: null,
      })
    ).toBe(-2);
  });
});
