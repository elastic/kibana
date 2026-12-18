/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ApdexThreshold } from '../apdex';
import type { FrustrationCounts } from '../frustration';

/** A page and the page loads of it. */
export interface TopPage {
  /** The route the app reports for the page, like `/products/{slug}`, or its URL without one. */
  url: string;
  pageLoads: number;
  /**
   * In-app route changes to the page: navigations that stayed in the same document (soft
   * navigations), which have no load time and no LCP.
   */
  routeChanges: number;
  /** 75th percentile of the load time in milliseconds, `null` without a timed page load. */
  loadTimeP75Ms: number | null;
  /**
   * 75th percentile of the page's web vitals (LCP and INP in milliseconds), and its JS errors.
   * `null` when they are not known: a page without a route (they carry no URL to join on), or one
   * outside the pages with the most of them. A routed page with none in the range has 0 measurements.
   */
  lcpP75Ms: number | null;
  inpP75Ms: number | null;
  clsP75: number | null;
  /**
   * The measurements of each vital of the page, which its percentile and its rating need enough
   * of (`PAGE_MIN_VITAL_SAMPLES`). `null` when they are not known, as the vitals above.
   */
  lcpSamples: number | null;
  inpSamples: number | null;
  clsSamples: number | null;
  jsErrors: number | null;
  /** The Apdex of the page's loads at the application's T, from 0 to 1; `null` without a timed page load. */
  apdex: number | null;
  /** The timed page loads `apdex` is over. */
  apdexSamples: number;
}

/** A browser, operating system, device or country and the page loads from it. */
export interface BreakdownItem {
  name: string;
  pageLoads: number;
  /**
   * 75th percentile of its LCP and INP in milliseconds, and its JS errors. `null` when they are not
   * known: a segment outside those with the most web vitals and errors, which need not be the ones
   * loaded the most.
   */
  lcpP75Ms: number | null;
  inpP75Ms: number | null;
  jsErrors: number | null;
}

/** The page loads by browser, operating system, device and country. */
export interface Breakdowns {
  /** Every page load, the denominator of each row's share. */
  pageLoads: number;
  /** By page loads, descending. */
  browsers: BreakdownItem[];
  /** By page loads, descending. */
  operatingSystems: BreakdownItem[];
  /** By page loads, descending. */
  devices: BreakdownItem[];
  /**
   * By page loads, descending; the ISO 3166-1 alpha-2 code of the country. Empty without GeoIP
   * enrichment at ingest.
   */
  countries: BreakdownItem[];
  /** By page loads, descending; present when GeoIP enrichment includes region names/codes. */
  regions?: BreakdownItem[];
  /** By page loads, descending; present when GeoIP enrichment includes city names. */
  cities?: BreakdownItem[];
}

/** The clicks on one element. */
export interface TopClick {
  cssSelector: string;
  tagName: string | null;
  count: number;
}

/** The frustration signals on one element (`browser.css_selector`). */
export interface FrustratedElement extends FrustrationCounts {
  cssSelector: string;
  tagName: string | null;
  /** Distinct sessions with a signal on the element. */
  sessions: number;
  /** The path of the full URL with the most signals on the element; URLs differing only by query aren't combined. */
  topPage: string | null;
}

/** The frustration signals on one page path. */
export interface FrustratedPage extends FrustrationCounts {
  page: string;
  /** At least this many sessions: the maximum over the URLs of the path, not their union. */
  sessions: number;
}

/**
 * What users load and do in one application over the time range and environment: its top pages,
 * browsers, operating systems and devices, top clicked elements and frustration signals; every
 * list holds up to `TOP_ROWS` rows, the top pages up to `PAGE_LIST_ROWS`.
 */
export interface ApplicationUsage {
  /** By page loads, descending, up to `PAGE_LIST_ROWS`; the pages of navigation timings only. */
  topPages: TopPage[];
  breakdowns: Breakdowns;
  /**
   * Whether any web vital (LCP or INP) of the time range has a country: what the country map
   * draws. Not the same as `breakdowns.countries`, which counts the page loads, as the vitals of
   * a page loaded before the range can have a country that no page load in it has.
   */
  hasCountryVitals: boolean;
  /** By count, descending. */
  topClicks: TopClick[];
  /** User action click events only, the denominator of each selector's share. */
  totalClicks: number;
  frustration: FrustrationCounts & { sessions: number };
  /** By total, descending. */
  frustratedElements: FrustratedElement[];
  /** By total, descending. */
  frustratedPages: FrustratedPage[];
}

/** Counts from session summaries, extrapolated for sampling; not used for event row shares. */
export interface SessionUsageTotals {
  /** Includes click spans and other click events beyond the selector breakdown. */
  clicks?: number;
  jsErrors?: number;
  frustration?: ApplicationUsage['frustration'];
}

/** The usage of one application, with its environments. */
export interface ApplicationUsageResponse extends ApplicationUsage {
  serviceName: string;
  /** The application's Apdex target T, which `topPages[].apdex` is scored at. */
  apdexThreshold: ApdexThreshold;
  sessionTotals?: SessionUsageTotals;
  /**
   * The sessions whose summaries the breakdowns, their segments and `hasCountryVitals` read, which
   * the country map reads too, without the range, which the map takes from its time range; `null`
   * when they come from the events.
   */
  summariesQuery: estypes.QueryDslQueryContainer | null;
  /** The environments with browser data, whatever the `environment` filter, for the picker. */
  environments: string[];
}
