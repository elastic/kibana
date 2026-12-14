/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDirection, type ChangeVerdict } from './change_direction';
import type { ChangeUnit } from './negligible_change';
import { isRolloutAfter } from './release_markers';
import { TOP_ROWS } from './top_rows';
import type { VersionMetrics } from './types/versions';

/** The busiest versions the table keeps. */
export const BUSIEST_VERSION_ROWS = TOP_ROWS;

/** The versions first seen last the table keeps next to the busiest, so a canary release shows. */
export const NEWEST_VERSION_ROWS = 3;

/**
 * Recorded sessions (before they are scaled up by the sampling rate) a version needs for its rates
 * to be called better or worse than another's.
 */
export const MIN_VERSION_SESSIONS = 50;

/** How far before the time range a version counts as seen, to find when it first was. */
export const VERSION_FIRST_SEEN_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

/** What orders a version among the others: the time it was first seen. */
export interface VersionIdentity {
  version: string;
  /** In epoch milliseconds. */
  firstSeen: number;
  /** Already running when the data starts: see `markBaselineVersions`. */
  isBaseline?: boolean;
}

const compareNames = (a: VersionIdentity, b: VersionIdentity): number =>
  a.version.localeCompare(b.version, 'en', { numeric: true });

/**
 * Orders versions by when they were first seen, oldest first, not by their text (`10.0` sorts
 * before `9.0` as a string). The baseline versions come first, ordered by their names, as their
 * first sighting is when they were first read and not their release. Versions first seen at the
 * same time fall back to their names, numbers in them read as numbers, so the order never depends
 * on the order the versions arrive in.
 */
export const compareByFirstSeen = (a: VersionIdentity, b: VersionIdentity): number => {
  if (Boolean(a.isBaseline) !== Boolean(b.isBaseline)) {
    return a.isBaseline ? -1 : 1;
  }
  return (a.isBaseline ? 0 : a.firstSeen - b.firstSeen) || compareNames(a, b);
};

/**
 * `versions` with those that were already running when the data starts marked as the baseline: the
 * ones first seen no more than `RELEASE_MARKER_MIN_GAP_MS` after the earliest sighting, as for
 * mobile releases. Their first sighting is when they were first read, not their release, so they
 * are ordered by their names and not by it.
 *
 * Only when the data may reach back past `windowStart`: an earliest sighting well after it is the
 * application's own start, and the first sightings after it are releases.
 */
export const markBaselineVersions = <TVersion extends VersionIdentity>(
  versions: readonly TVersion[],
  windowStart: number
): Array<TVersion & { isBaseline: boolean }> => {
  const earliest = Math.min(...versions.map(({ firstSeen }) => firstSeen));
  const isCut = !isRolloutAfter(earliest, windowStart);
  return versions.map((version) => ({
    ...version,
    isBaseline: isCut && !isRolloutAfter(version.firstSeen, earliest),
  }));
};

/** The versions, oldest first seen first. */
export const sortByFirstSeen = <TVersion extends VersionIdentity>(
  versions: readonly TVersion[]
): TVersion[] => [...versions].sort(compareByFirstSeen);

/** The versions first seen before `version`, oldest first; none when it isn't among `versions`. */
export const versionsBefore = <TVersion extends VersionIdentity>(
  versions: readonly TVersion[],
  version: string
): TVersion[] => {
  const ordered = sortByFirstSeen(versions);
  const index = ordered.findIndex((candidate) => candidate.version === version);
  return index < 0 ? [] : ordered.slice(0, index);
};

/**
 * The versions the table shows, newest first seen first: the `busiest` by sessions and the
 * `newest` by first sighting. A canary release that few sessions run is among the newest.
 */
export const selectVersions = <TVersion extends VersionIdentity & { sessions: number }>(
  versions: readonly TVersion[],
  { busiest = BUSIEST_VERSION_ROWS, newest = NEWEST_VERSION_ROWS } = {}
): TVersion[] => {
  const newestFirst = sortByFirstSeen(versions).reverse();
  const byBusiest = [...newestFirst].sort((a, b) => b.sessions - a.sessions);
  const kept = new Set([...byBusiest.slice(0, busiest), ...newestFirst.slice(0, newest)]);
  return newestFirst.filter((version) => kept.has(version));
};

export const VERSION_COMPARED_METRICS = [
  'lcp',
  'inp',
  'cls',
  'jsErrorsPerLoad',
  'failedHttpRatio',
] as const;

export type VersionComparedMetric = (typeof VERSION_COMPARED_METRICS)[number];

/** How each compared metric's change is read; all of them are better when lower. */
export const VERSION_METRIC_CHANGE_UNITS: Record<VersionComparedMetric, ChangeUnit> = {
  lcp: 'relative',
  inp: 'relative',
  cls: 'relative',
  jsErrorsPerLoad: 'relative',
  failedHttpRatio: 'percentagePoints',
};

/** JS errors per page load; `null` without a page load. */
export const jsErrorsPerLoadOf = ({ jsErrors, pageLoads }: VersionMetrics): number | null =>
  pageLoads > 0 ? jsErrors / pageLoads : null;

/** The share of HTTP requests that failed; `null` without a request. */
export const failedHttpRatioOf = ({
  failedHttpRequests,
  httpRequests,
}: VersionMetrics): number | null => (httpRequests > 0 ? failedHttpRequests / httpRequests : null);

const metricValueOf = (metrics: VersionMetrics, metric: VersionComparedMetric): number | null => {
  switch (metric) {
    case 'jsErrorsPerLoad':
      return jsErrorsPerLoadOf(metrics);
    case 'failedHttpRatio':
      return failedHttpRatioOf(metrics);
    default:
      return metrics[metric];
  }
};

/**
 * `unknown` when a value is missing or a side has too few sessions to tell, `unchanged` for a change
 * that is noise: the verdicts of the scorecard (`getDirection`), of which all of these metrics are
 * better when lower.
 */
export type VersionVerdict = ChangeVerdict;

export interface VersionMetricComparison {
  metric: VersionComparedMetric;
  value: number | null;
  baseline: number | null;
  /** `value - baseline`, `null` when either is missing. */
  delta: number | null;
  verdict: VersionVerdict;
}

const verdictOf = (
  metric: VersionComparedMetric,
  value: number | null,
  baseline: number | null,
  hasEnoughSessions: boolean
): VersionVerdict =>
  hasEnoughSessions
    ? getDirection('lower', value, baseline, VERSION_METRIC_CHANGE_UNITS[metric])
    : 'unknown';

/**
 * Each compared metric of `selected` against `baseline`. A verdict needs `MIN_VERSION_SESSIONS` on
 * both sides, so a young version's first few sessions never read as a regression.
 */
export const compareVersionMetrics = (
  selected: VersionMetrics,
  baseline: VersionMetrics
): VersionMetricComparison[] => {
  const hasEnoughSessions =
    selected.recordedSessions >= MIN_VERSION_SESSIONS &&
    baseline.recordedSessions >= MIN_VERSION_SESSIONS;
  return VERSION_COMPARED_METRICS.map((metric) => {
    const value = metricValueOf(selected, metric);
    const baselineValue = metricValueOf(baseline, metric);
    return {
      metric,
      value,
      baseline: baselineValue,
      delta: value !== null && baselineValue !== null ? value - baselineValue : null,
      verdict: verdictOf(metric, value, baselineValue, hasEnoughSessions),
    };
  });
};
