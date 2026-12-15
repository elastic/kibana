/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CORE_WEB_VITAL, CORE_WEB_VITAL_THRESHOLDS } from './core_web_vitals';
import type { TopPage } from './types/usage';

/**
 * The fewest measurements a web vital of a page needs before its 75th percentile is shown or rated:
 * below it, one slow visit decides the value.
 */
export const PAGE_MIN_VITAL_SAMPLES = 10;

/** The fewest sessions that started on a page before its bounce rate is shown. */
export const PAGE_MIN_ENTRY_SESSIONS = 10;

/**
 * Whether a page passes the Core Web Vitals, as Google rates them:
 * - `pass`: each vital with enough measurements is good at the 75th percentile;
 * - `fail`: one of them is not;
 * - `insufficient`: no vital has enough measurements to say;
 * - `notReported`: the page's vitals cannot be attributed to it, as for an app that reports no
 *   route: the vitals carry the route of their page and no URL.
 */
export type CoreWebVitalsAssessment = 'pass' | 'fail' | 'insufficient' | 'notReported';

type PageVitals = Pick<
  TopPage,
  'lcpP75Ms' | 'inpP75Ms' | 'clsP75' | 'lcpSamples' | 'inpSamples' | 'clsSamples'
>;

const vitalsOf = (page: PageVitals) =>
  [
    { vital: CORE_WEB_VITAL.lcp, p75: page.lcpP75Ms, samples: page.lcpSamples },
    { vital: CORE_WEB_VITAL.inp, p75: page.inpP75Ms, samples: page.inpSamples },
    { vital: CORE_WEB_VITAL.cls, p75: page.clsP75, samples: page.clsSamples },
  ] as const;

/** Whether a vital of the page has enough measurements to show its 75th percentile. */
export const hasEnoughSamples = (samples: number | null): boolean =>
  samples !== null && samples >= PAGE_MIN_VITAL_SAMPLES;

/** The Core Web Vitals assessment of a page, from the 75th percentile of each vital. */
export const assessCoreWebVitals = (page: PageVitals): CoreWebVitalsAssessment => {
  const vitals = vitalsOf(page);
  if (vitals.every(({ samples }) => samples === null)) {
    return 'notReported';
  }
  const rated = vitals.filter(({ p75, samples }) => p75 !== null && hasEnoughSamples(samples));
  if (rated.length === 0) {
    return 'insufficient';
  }
  return rated.every(({ vital, p75 }) => (p75 ?? 0) <= CORE_WEB_VITAL_THRESHOLDS[vital].good)
    ? 'pass'
    : 'fail';
};

/**
 * How far a page is from passing, to rank the pages by: the 75th percentile of its worst rated vital
 * over that vital's good limit, so above 1 fails and the furthest from passing is the highest. A page
 * that cannot be rated comes below every rated one.
 */
export const passingDistance = (page: PageVitals): number => {
  const rated = vitalsOf(page).filter(
    ({ p75, samples }) => p75 !== null && hasEnoughSamples(samples)
  );
  if (rated.length === 0) {
    return assessCoreWebVitals(page) === 'insufficient' ? -1 : -2;
  }
  return Math.max(
    ...rated.map(({ vital, p75 }) => (p75 ?? 0) / CORE_WEB_VITAL_THRESHOLDS[vital].good)
  );
};

/** The order a failing page comes first in, then a passing one, then one that cannot be rated. */
export const ASSESSMENT_ORDER: Record<CoreWebVitalsAssessment, number> = {
  fail: 3,
  pass: 2,
  insufficient: 1,
  notReported: 0,
};
