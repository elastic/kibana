/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreWebVital, VitalRating } from '../core_web_vitals';
import type { ChangeUnit } from '../negligible_change';
import type { OverviewFilterOptions } from '../overview_filters';
import type { VitalRatings } from './applications';

export const MEASURE_UNITS = ['count', 'ms', 'score', 'rate', 'ratio'] as const;
export type MeasureUnit = (typeof MEASURE_UNITS)[number];

/** The change units a scorecard measure uses; the scorecard has no score-unit change such as Apdex's. */
export const SCORECARD_CHANGE_UNITS = [
  'relative',
  'percentagePoints',
] as const satisfies readonly ChangeUnit[];
export type ScorecardChangeUnit = (typeof SCORECARD_CHANGE_UNITS)[number];

/** `neutral` is a change that is neither better nor worse, such as traffic; `unknown` lacks a value. */
export const SCORECARD_VERDICTS = ['better', 'worse', 'unchanged', 'neutral', 'unknown'] as const;
export type ScorecardVerdict = (typeof SCORECARD_VERDICTS)[number];

export interface ScorecardMeasure {
  id: string;
  label: string;
  unit: MeasureUnit;
  value: number | null;
  previous: number | null;
  /**
   * The change to the previous period: relative, or for shares the difference of both (0.01 is one
   * percentage point), as `changeUnit` says. `null` without both values, or a relative change from
   * zero.
   */
  change: number | null;
  changeUnit: ScorecardChangeUnit;
  /** Better, worse or unchanged by the same cutoffs as the Overview's KPIs. */
  direction: ScorecardVerdict;
  /**
   * How the measure usually is, so one unusual period doesn't read as a trend: its mean over the
   * four periods before this one that have data, the web vitals' percentiles over all four.
   * `null` without data then.
   */
  baseline: number | null;
  /** The change from the baseline, in the unit of `change`. */
  baselineChange: number | null;
  /**
   * How many samples this period's value comes from, e.g. the timed page loads of the load time or
   * the HTTP requests of the failed share; `null` for a count, which is its own sample.
   */
  sampleCount: number | null;
  /** Google's rating of a web vital, `null` for the other measures or without a value. */
  rating: VitalRating | null;
  /** Share of samples per rating of a web vital. */
  ratings: VitalRatings | null;
}

export const SCORECARD_SECTION_IDS = ['traffic', 'webVitals'] as const;
export type ScorecardSectionId = (typeof SCORECARD_SECTION_IDS)[number];

export interface ScorecardSection {
  id: ScorecardSectionId;
  title: string;
  measures: ScorecardMeasure[];
}

export interface ScorecardPeriod {
  start: number;
  end: number;
}

/** The vitals Google's Core Web Vitals assessment rates, in its order. */
export const ASSESSED_CORE_WEB_VITALS = [
  'lcp',
  'inp',
  'cls',
] as const satisfies readonly CoreWebVital[];
export type AssessedCoreWebVital = (typeof ASSESSED_CORE_WEB_VITALS)[number];

export const CORE_WEB_VITALS_ASSESSMENT_STATUSES = ['passed', 'failed', 'notAssessed'] as const;
export type CoreWebVitalsAssessmentStatus = (typeof CORE_WEB_VITALS_ASSESSMENT_STATUSES)[number];

/**
 * Google's Core Web Vitals assessment of a period: passed when LCP, CLS and, with samples, INP are
 * all good at the 75th percentile; not assessed without LCP or CLS samples.
 */
export interface CoreWebVitalsAssessment {
  status: CoreWebVitalsAssessmentStatus;
  /** The vitals that are not good, in LCP, INP, CLS order. */
  failing: AssessedCoreWebVital[];
}

/** How many pages failing the Core Web Vitals the scorecard lists. */
export const MAX_WORST_PAGES = 5;

/** The longest page a worst page can be: a route, which is short, since only a page with one has vitals. */
export const MAX_WORST_PAGE_LENGTH = 512;

/** A page that fails the Core Web Vitals assessment: a vital that is not good at its 75th percentile. */
export interface ScorecardWorstPage {
  /** The route the app reports for the page, like `/products/{slug}`, or its URL without one. */
  page: string;
  pageLoads: number;
  lcpP75Ms: number | null;
  inpP75Ms: number | null;
  clsP75: number | null;
  /** The assessed vitals that are not good, in LCP, INP, CLS order. */
  failing: AssessedCoreWebVital[];
  jsErrors: number | null;
}

export interface ScorecardReport {
  serviceName: string;
  environment?: string;
  /** The environments of the application, for a picker. */
  environments: string[];
  /** Filter values in the period for the scorecard's filter pickers (omitted in workflow output). */
  filterOptions?: OverviewFilterOptions;
  period: ScorecardPeriod;
  previousPeriod: ScorecardPeriod;
  /** The four periods before this one, that the measures' baselines cover. */
  baselinePeriod: ScorecardPeriod;
  coreWebVitals: {
    current: CoreWebVitalsAssessment;
    previous: CoreWebVitalsAssessment;
  };
  generatedAt: number;
  sections: ScorecardSection[];
  /** The pages with the most page loads that fail the Core Web Vitals, most loaded first. */
  worstPages: ScorecardWorstPage[];
}
