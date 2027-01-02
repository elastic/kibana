/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ApdexThreshold } from '../apdex';
import type { ExperienceCounts } from '../experience_score';
import type { OverviewFilterOptions, OverviewPercentile } from '../overview_filters';
import type { ComparedValue, HistogramBuckets, WebVitals } from './applications';

/** One bucket of the Overview trend; both charts read the same buckets. */
export interface OverviewTrendPoint {
  /** Start of the bucket, in epoch milliseconds. */
  timestamp: number;
  pageLoads: number;
  /** The requested percentile of the load time in milliseconds, `null` without a timed page load. */
  loadTimePercentileMs: number | null;
  /** The Session Apdex of the sessions that started in the bucket, from 0 to 1; `null` without one. */
  experienceScore: number | null;
}

/** A percentile over the page loads of the time range. */
export interface LoadTime {
  /** The requested percentile in milliseconds, `null` without a timed page load. */
  percentileMs: number | null;
}

/**
 * One EDOT Browser application's vitals and trend over the requested time range and environment.
 * The KPI row has a route of its own (`ApplicationOverviewKpisResponse`).
 */
export interface ApplicationOverview {
  serviceName: string;
  /** The percentile of the load time and its trend, 75 unless the request asked for another. */
  percentile: OverviewPercentile;
  pageLoads: { count: number };
  loadTime: LoadTime;
  webVitals: WebVitals;
  /** The same buckets over the whole time range; empty ones included. */
  trend: OverviewTrendPoint[];
  /** The Apdex target T the trend's sessions are rated with. */
  apdexThreshold?: ApdexThreshold;
  /** Some or all buckets assign page loads to the start of their session. */
  trendFromSummaries?: boolean;
  /** The buckets of the trend. */
  trendHistogram: HistogramBuckets;
}

export interface ApplicationTrendSourceResponse {
  /** Lens supplies the time range. A null scope selects events instead of session summaries. */
  summariesQuery: estypes.QueryDslQueryContainer | null;
}

export interface ApplicationOverviewResponse {
  overview: ApplicationOverview;
  /**
   * The environments this application reported in the time range, whatever the `environment`
   * filter, for the picker. Each environment field (`service.environment` and
   * `deployment.environment.name`) keeps its 100 most used, so up to 200 in total. Names longer than
   * the route accepts are left out.
   */
  environments: string[];
  /**
   * The values of each filter with their page loads in the time range and environment, narrowed
   * by the other selected filters; each filter lists its ten most used.
   */
  filters: OverviewFilterOptions;
}

/** The tiles of the Overview that open Discover, each over the events behind its value. */
export const DISCOVER_TILES = [
  'sessions',
  'errorFreeSessions',
  'pageLoads',
  'loadTime',
  'jsErrors',
  'failedHttpRequests',
  'requestLatency',
] as const;

export type DiscoverTile = (typeof DISCOVER_TILES)[number];

/**
 * The ES|QL that Discover opens for each tile: the events behind its value, with the Overview's
 * environment, filters and KQL query written in. It reads the time range from Discover's own
 * (`?_tstart` and `?_tend`).
 */
export type OverviewDiscoverQueries = Record<DiscoverTile, string>;

/**
 * The Overview's KPI row: each value over the time range against the period of equal length
 * before it. A value is `null` without the data to compute it.
 */
export interface ApplicationOverviewKpisResponse {
  /** The percentile of the load time, 75 unless the request asked for another. */
  percentile: OverviewPercentile;
  /**
   * Sessions with activity in the period. Without a page filter or a query, every KPI comes from
   * the session summaries (the sessions that overlap the period, with all their events); otherwise
   * from the events in the period.
   */
  sessions: ComparedValue;
  /** The share of the sessions without a JS error or a failed HTTP request, from 0 to 1. */
  errorFreeSessions: ComparedValue;
  pageLoads: ComparedValue;
  /** The load time at `percentile`, in milliseconds. */
  loadTime: ComparedValue;
  jsErrors: ComparedValue;
  /** The share of the HTTP requests with a known outcome that failed, from 0 to 1. */
  failedHttpRequests: ComparedValue;
  /** The average duration of the HTTP requests, in milliseconds. */
  requestLatency: ComparedValue;
  /** The application's Apdex target T, which the sessions are rated with. */
  apdexThreshold: ApdexThreshold;
  /**
   * The Session Apdex of the sessions, from 0 to 1. Only the session summaries rate sessions, so
   * `null` when the KPIs come from the events (a page filter, a query or no summaries).
   */
  experienceScore: ComparedValue;
  /** What each tile opens in Discover, for the KPI row and the charts of the same events. */
  discover: OverviewDiscoverQueries;
  /** The current period's counts that the tooltips name. */
  counts: {
    sessionsWithErrors: number;
    loadTimeSamples: number;
    /** The estimated sessions of each rating the Session Apdex is over, weighted by the sampling rate. */
    experience: ExperienceCounts;
    /** The recorded sessions the Session Apdex is over; `null` when they can't be rated, 0 when there are none. */
    experienceSamples: number | null;
    httpRequests: number;
    failedHttpRequests: number;
  };
  /**
   * Present when a page filter or a KQL query made the request read events, though the session
   * summaries reach the time range, and the events do not: they were kept from `from`, or not at
   * all (`null`). Without a previous value or delta, as the period before the events has none, and
   * when `from` is not before the end of the range, or `null`, the sessions, page loads and JS
   * errors are `null` too, not zero.
   */
  eventsCoverage?: { from: number | null };
}

/** A page that sessions started on, and how those sessions went. */
export interface EntryPage {
  /**
   * The page the sessions landed on, as Top pages names it: its route (`/products/{slug}`), or the
   * path of its URL without one, or in a summary written before routes were kept.
   */
  page: string;
  /** Extrapolated for session sampling. */
  sessions: number;
  /** The sessions recorded, which the minimum sample sizes are for. */
  recordedSessions: number;
  /** The share of these sessions that left without visiting another page, from 0 to 1. */
  bounceRate: number;
}

/**
 * The sessions that viewed a page, those with a failed request on it and those that ended on it,
 * extrapolated for session sampling.
 */
export interface PageSessions {
  /** The page as Top pages names it, as `EntryPage.page`. */
  page: string;
  /** The sessions that viewed the page among their first pages: what the rates are of. */
  viewed: number;
  /** The sessions recorded that `viewed` stands for, which the minimum sample size is for. */
  recordedViewed: number;
  /** The sessions with at least one failed HTTP request on the page. */
  failedRequests: number;
  /** The sessions whose last page was this one. */
  exits: number;
}

/**
 * The pages sessions started on over the time range, environment and the filters the session
 * summaries have too (browser, OS, device, country and app version), from the most sessions.
 */
export interface ApplicationEntryPagesResponse {
  /**
   * Whether the time range has session summaries, whatever the filters: with some, a page missing
   * from a complete list had no session start on it.
   */
  hasSummaries: boolean;
  /** The pages with the most sessions first. */
  entryPages: EntryPage[];
  /**
   * Whether every page sessions started on is listed, so a page that is not had none; otherwise it
   * had fewer than the last one listed.
   */
  isComplete: boolean;
  /**
   * The pages sessions viewed, failed a request on or ended on, with the most views first. Only the
   * summaries that name pages by route count: a page missing from a list had none in it.
   */
  pageSessions: PageSessions[];
  /**
   * Whether each of the three lists has every page, so a page missing from it had no session;
   * otherwise it had fewer than the last page listed.
   */
  pageSessionsComplete: { viewed: boolean; failedRequests: boolean; exits: boolean };
  /**
   * Whether the summaries of the time range were all written before they named pages by route, so
   * a page named by its route is not found even if sessions started on it.
   */
  summariesWithoutRoutes: boolean;
}

/**
 * Why the sessions of a page are not known: the session summaries do not reach the time range, the
 * request has a filter they cannot answer (a KQL query reads single events), or the summaries of the
 * range were written before they named pages by route.
 */
export type PageSessionsGap = 'noSummaries' | 'unsupportedFilter' | 'summariesWithoutRoutes';

/** The attributes the web vitals of a page are broken down by, to find for whom it is poor. */
export const PAGE_SEGMENT_DIMENSIONS = [
  'appVersion',
  'browser',
  'os',
  'device',
  'country',
] as const;
export type PageSegmentDimension = (typeof PAGE_SEGMENT_DIMENSIONS)[number];

/** Each attribute by itself, to map over into a value of each that the types check is complete. */
export const BY_PAGE_SEGMENT_DIMENSION: Readonly<
  Record<PageSegmentDimension, PageSegmentDimension>
> = {
  appVersion: 'appVersion',
  browser: 'browser',
  os: 'os',
  device: 'device',
  country: 'country',
};

/** The web vitals a page's segments are rated by. */
export const PAGE_SEGMENT_VITALS = ['lcp', 'inp', 'cls'] as const;
export type PageSegmentVital = (typeof PAGE_SEGMENT_VITALS)[number];

/** Each vital by itself, as `BY_PAGE_SEGMENT_DIMENSION`. */
export const BY_PAGE_SEGMENT_VITAL: Readonly<Record<PageSegmentVital, PageSegmentVital>> = {
  lcp: 'lcp',
  inp: 'inp',
  cls: 'cls',
};

/** The Core Web Vitals of a page, with the share of the measurements in each rating. */
export type PageWebVitals = Pick<WebVitals, PageSegmentVital>;

/** One value of an attribute, e.g. a browser, and its measurements of each vital on the page. */
export interface PageSegment {
  name: string;
  /** The measurements of each vital, and those rated poor. */
  vitals: Record<PageSegmentVital, { samples: number; poor: number }>;
}

/** The details of one page of Top pages, for its flyout. */
export interface ApplicationPageDetailsResponse {
  /** The web vitals of the page, with the share of its measurements in each rating. */
  webVitals: PageWebVitals;
  /**
   * The sessions that viewed the page among their first pages, those that started on it, and those
   * of them that left without another page, those with a failed request on it and those that ended
   * on it. `null` with `sessionsGap` saying why.
   */
  sessions: {
    viewed: number;
    started: number;
    bounced: number;
    failedRequests: number;
    exits: number;
  } | null;
  sessionsGap: PageSessionsGap | null;
  /**
   * The values of each attribute with the most web vital measurements on the page, as the
   * Overview's filters name them, so a segment where a vital is poor more often stands out.
   */
  segments: Record<PageSegmentDimension, PageSegment[]>;
}
