/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLSingleAstItem } from '@elastic/esql/types';
import { pick } from 'lodash';
import { partitionFilterValues } from '../filter_values';
import { CRASH_EVENTS } from '../otel_data';
import type { HistogramInterval } from '../types/applications';
import {
  isJavascriptCrash,
  reportOsVersion,
  reportRelease,
  sightedRelease,
} from './crash_fingerprint';
import { CRASH_TIME, SENT_LATE } from './crash_time';
import type { RESULT_COLUMNS } from './fields';
import {
  inValues,
  mobileColumn,
  nonEmpty,
  nonEmptyOr,
  normalizedSessionId,
  resultColumn,
  sessionsStat,
} from './fields';
import {
  MOBILE_FILTER_VALUES,
  hasOwnOsMajorVersion,
  mobilePanelQuery,
  osMajorVersion,
  withMobileFilters,
  type MobilePanelFilters,
} from './filters';
import { omitMobileFilters, type MobileFilterName, type MobileFilters } from './mobile_filters';
import { MAX_SERIES_ROWS, shareOf, toEsqlDuration } from './series';

/**
 * The filters on what crashed, which an EDOT iOS report's own lines tell: it is sent with the
 * resource of the next launch, which may run an update of the app or the OS.
 */
export const CRASHED_FILTER_NAMES = [
  'release',
  'osVersion',
] as const satisfies readonly MobileFilterName[];

export interface CrashEventsRange {
  start: number;
  end: number;
  /** The release filter's values, applied after attributing EDOT iOS crash reports to the release in the report. */
  release?: MobileFilters['release'];
  /** The OS version filter's values, applied after attributing EDOT iOS crash reports to the OS in the report. */
  osVersion?: MobileFilters['osVersion'];
}

/** Whether a document is an on-time crash reported by EDOT Android or EDOT iOS. */
export const isCrashEvent = (): ESQLAstExpression =>
  esql.exp`${inValues('eventName', CRASH_EVENTS)} AND NOT COALESCE(${esql.exp(SENT_LATE)}, false)`;

/**
 * Whether a document is an on-time native crash, which the crash rates count. A fatal JavaScript
 * error of React Native is an error rather than a crash (https://github.com/elastic/rum-dev/issues/64),
 * though the Crashes tab still lists it.
 */
const isNativeCrashEvent = (): ESQLAstExpression =>
  esql.exp`${isCrashEvent()} AND NOT COALESCE(${isJavascriptCrash()}, false)`;

const isCrashEventName = (): ESQLAstExpression =>
  esql.exp`COALESCE(${inValues('eventName', CRASH_EVENTS)}, false)`;

/** The release in a crash's EDOT iOS report: `NULL` for any other document, empty without one. */
const crashReportRelease = (isCrash: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(${isCrash}, ${reportRelease()}, NULL)`;

/** The OS version in a crash's EDOT iOS report, as `crashReportRelease` reads its release. */
const crashReportOsVersion = (isCrash: ESQLAstExpression): ESQLAstExpression =>
  esql.exp`CASE(${isCrash}, ${reportOsVersion()}, NULL)`;

/**
 * `query`'s documents on an included release and OS version, and every crash: on the indexed
 * fields, so Lucene can filter them, while an EDOT iOS report can come from a later release or OS
 * than the one that crashed, so the attribution after it decides.
 */
const withIncludedOrCrashes = (
  query: ComposerQuery,
  { release = [], osVersion = [] }: Pick<MobileFilters, 'release' | 'osVersion'>
): ComposerQuery => {
  const releases = partitionFilterValues(release).include;
  const ownOsVersion = hasOwnOsMajorVersion(partitionFilterValues(osVersion).include);
  const included = [
    ...(releases.length > 0 ? [inValues('serviceVersion', releases)] : []),
    ...(ownOsVersion ? [ownOsVersion] : []),
  ];
  if (included.length === 0) {
    return query;
  }
  const allIncluded = included.reduce((all, condition) => esql.exp`(${all}) AND (${condition})`);
  return query.pipe`WHERE (${allIncluded}) OR ${inValues('eventName', CRASH_EVENTS)}`;
};

/**
 * The panel documents of `filters`, as sent, with the release and OS version filters on what
 * crashed, as `mobilePanelRangeQuery` applies them: a crash by the release and OS version in its
 * EDOT iOS report, any other document by its own. For Discover, which shows the documents' own
 * fields and dates them at their `@timestamp`.
 */
export const mobilePanelCrashedQuery = ({
  serviceName,
  filters = {},
}: MobilePanelFilters): ComposerQuery => {
  const crashedFilters = pick(filters, CRASHED_FILTER_NAMES);
  const documents = mobilePanelQuery({
    serviceName,
    filters: omitMobileFilters(filters, CRASHED_FILTER_NAMES),
  });
  if (Object.keys(crashedFilters).length === 0) {
    return documents;
  }
  const crashRelease = resultColumn('crashRelease');
  const crashOsVersion = resultColumn('crashOsVersion');
  const isCrash = resultColumn('isCrash');
  const attributed = withIncludedOrCrashes(documents, crashedFilters)
    .pipe`EVAL ${isCrash} = ${isCrashEventName()}`
    .pipe`EVAL ${crashRelease} = ${crashReportRelease(isCrash)},
      ${crashOsVersion} = ${crashReportOsVersion(isCrash)}`.pipe`EVAL
      ${crashRelease} = ${nonEmptyOr(
        crashRelease,
        esql.exp`TO_STRING(${mobileColumn('serviceVersion')})`
      )},
      ${crashOsVersion} = ${nonEmptyOr(crashOsVersion, mobileColumn('osVersion'))}`;
  return withMobileFilters(attributed, crashedFilters, {
    ...MOBILE_FILTER_VALUES,
    release: () => crashRelease,
    osVersion: () => osMajorVersion(crashOsVersion),
  }).pipe`DROP ${isCrash}, ${crashRelease}, ${crashOsVersion}`;
};

export interface CrashEventsInRangeOptions {
  /** For which releases ran: an EDOT iOS report without a `Version:` line counts on no release. */
  releaseSightings?: boolean;
}

/**
 * Documents of `[start, end)` when run with a `mobileTimeFilter(start, end, ...)` window: non-crash
 * events keep `@timestamp`, `service.version` and `os.version`, while on-time crashes are dated at
 * `CRASH_TIME` and attributed to the release and OS version in an EDOT iOS report.
 * `release_sighting` says whether a document shows its release ran: all but an EDOT iOS crash
 * report without a `Version:` line.
 */
export const withCrashEventsInRange = (
  query: ComposerQuery,
  { start, end, release = [], osVersion }: CrashEventsRange,
  { releaseSightings = false }: CrashEventsInRangeOptions = {}
): ComposerQuery => {
  const serviceVersion = mobileColumn('serviceVersion');
  const osVersionColumn = mobileColumn('osVersion');
  const crashRelease = resultColumn('crashRelease');
  const crashOsVersion = resultColumn('crashOsVersion');
  const isCrash = resultColumn('isCrash');
  const ranRelease = releaseSightings
    ? sightedRelease(crashRelease, esql.exp`TO_STRING(${serviceVersion})`)
    : nonEmptyOr(crashRelease, esql.exp`TO_STRING(${serviceVersion})`);
  const inRange = withIncludedOrCrashes(query, { release, osVersion })
    .pipe`EVAL ${isCrash} = ${isCrashEventName()}`
    .pipe`WHERE NOT COALESCE(${isCrash} AND ${esql.exp(SENT_LATE)}, false)`
    .pipe`EVAL @timestamp = CASE(${isCrash}, ${esql.exp(CRASH_TIME)}, TO_DATETIME(@timestamp))`
    .pipe`WHERE @timestamp >= TO_DATETIME(${{ range_start: new Date(start).toISOString() }})
      AND @timestamp < TO_DATETIME(${{ range_end: new Date(end).toISOString() }})`
    .pipe`EVAL ${crashRelease} = ${crashReportRelease(isCrash)},
      ${crashOsVersion} = ${crashReportOsVersion(isCrash)},
      ${resultColumn('releaseSighting')} = COALESCE(${crashRelease} != "", true)`
    .pipe`EVAL ${serviceVersion} = ${ranRelease},
      ${osVersionColumn} = ${nonEmptyOr(crashOsVersion, osVersionColumn)}`
    .pipe`DROP ${isCrash}, ${crashRelease}, ${crashOsVersion}`;

  return withMobileFilters(inRange, { release, osVersion });
};

/** Panel documents in `[start, end)`, attributing delayed EDOT iOS crashes to when and where they crashed. */
export const mobilePanelRangeQuery = (
  { serviceName, filters = {} }: MobilePanelFilters,
  start: number,
  end: number,
  options?: CrashEventsInRangeOptions
): ComposerQuery =>
  withCrashEventsInRange(
    mobilePanelQuery({ serviceName, filters: omitMobileFilters(filters, CRASHED_FILTER_NAMES) }),
    { start, end, release: filters.release, osVersion: filters.osVersion },
    options
  );

/** Distinct sessions (`session.id`, case-insensitive) with an on-time native crash, as a `STATS` field. */
export const crashedSessionsStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedSessions')} = COUNT_DISTINCT(${normalizedSessionId()})`,
    isNativeCrashEvent(),
  ]);

/** Distinct installations with an on-time native crash, as a `STATS` field. */
export const crashedUsersStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedUsers')} = COUNT_DISTINCT(${nonEmpty(mobileColumn('installationId'))})`,
    isNativeCrashEvent(),
  ]);

/** Distinct sessions and crashed sessions, for a crash rate. */
export const crashRateStats = (): ESQLSingleAstItem[] => [sessionsStat(), crashedSessionsStat()];

/** Sessions and crashed sessions per time bucket, in the request's `time_zone`. */
export const withCrashRateSeries = (
  query: ComposerQuery,
  interval: HistogramInterval
): ComposerQuery => {
  const bucket = resultColumn('bucket');
  return query.pipe`STATS ${crashRateStats()} BY ${bucket} = TBUCKET(${toEsqlDuration(interval)})`
    .pipe`SORT ${bucket} ASC`.pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

export interface CrashRateSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
}

/** Share of sessions with a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without sessions. */
export const crashRateOf = (sessions: number, crashedSessions: number): number | null =>
  shareOf(sessions, crashedSessions);

/** Share without a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a denominator. */
export const crashFreeShareOf = (total: number, crashed: number): number | null => {
  const rate = crashRateOf(total, crashed);
  return rate === null ? null : 1 - rate;
};
