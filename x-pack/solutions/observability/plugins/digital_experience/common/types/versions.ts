/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HistogramBuckets } from './applications';

/** What one version, or a group of versions, did over the time range. */
export interface VersionMetrics {
  /** Sessions that ran the version; scaled up by the sessions' sampling rates. */
  sessions: number;
  /**
   * The sessions that were recorded, before they are scaled up: what a verdict can rest on, as one
   * recorded session at a 1% sampling rate stands for 100.
   */
  recordedSessions: number;
  /** Scaled up by the sessions' sampling rates, like the sessions. */
  pageLoads: number;
  /** 75th percentile of the largest contentful paint, in milliseconds; `null` without a sample. */
  lcp: number | null;
  /** 75th percentile of the interaction to next paint, in milliseconds; `null` without a sample. */
  inp: number | null;
  /** 75th percentile of the cumulative layout shift; `null` without a sample. */
  cls: number | null;
  jsErrors: number;
  httpRequests: number;
  failedHttpRequests: number;
}

/** One version of the application, the first time it was seen acting as its deploy marker. */
export interface VersionRow extends VersionMetrics {
  version: string;
  /**
   * When the version was first seen, in epoch milliseconds, looking back up to
   * `VERSION_FIRST_SEEN_LOOKBACK_MS` before the time range.
   */
  firstSeen: number;
  /** When the version was last seen in the time range, in epoch milliseconds. */
  lastSeen: number;
  /**
   * Already running when the data starts, so `firstSeen` is when it was first read and not its
   * release (`markBaselineVersions`).
   */
  isBaseline: boolean;
}

export interface VersionsResponse {
  serviceName: string;
  /** The environments of the application, whatever the `environment` filter, for the picker. */
  environments?: string[];
  /** The busiest versions and the newest, newest first. */
  versions: VersionRow[];
  /** Every version seen in the time range, those left out of `versions` included. */
  totalVersions: number;
}

/** A JS error group that the version brought: no earlier version has it. */
export interface NewErrorGroup {
  fingerprint: string;
  /** Of the group's latest error in the version. */
  type: string | null;
  message: string | null;
  events: number;
}

export interface VersionComparisonResponse {
  /** `null` when the version has no data in the time range. */
  version: VersionRow | null;
  /**
   * The version first seen right before it; `null` for the first version, and when it has no data
   * in the time range.
   */
  previous: VersionRow | null;
  /** The versions first seen before it, whether or not they have data in the time range. */
  earlierVersions: number;
  /** All the versions first seen before it, pooled; `null` when none of them has data in the range. */
  allPrevious: { versions: number; metrics: VersionMetrics } | null;
  newErrorGroups: NewErrorGroup[];
  /** Whether more groups than `newErrorGroups` are new in the version. */
  hasMoreNewErrorGroups: boolean;
}

/** One version's value in one time bucket. */
export interface VersionTrendPoint {
  /** The bucket's start, in epoch milliseconds. */
  time: number;
  version: string;
  value: number;
}

/** LCP and JS errors per page load of some versions over the time range, in `histogram`'s buckets. */
export interface VersionTrendsResponse {
  histogram: HistogramBuckets;
  /** The 75th percentile of LCP, in milliseconds, of the buckets with a sample. */
  lcp: VersionTrendPoint[];
  /** Of the buckets with a page load, of the recorded sessions. */
  jsErrorsPerLoad: VersionTrendPoint[];
}
