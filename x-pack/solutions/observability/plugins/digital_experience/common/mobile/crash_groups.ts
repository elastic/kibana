/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pick } from 'lodash';
import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLColumn } from '@elastic/esql/types';
import { CRASH_EVENTS, OTEL_LOGS_INDEX } from '../otel_data';
import { ERROR_GROUPS_ROWS, NETWORK_TYPE_ROWS, OS_NAME_ROWS, OS_VERSION_ROWS } from '../top_rows';
import {
  computedCrashFingerprint,
  crashFingerprint,
  crashFrames,
  isIosReport,
  reportOsVersion,
  reportRelease,
  sightedRelease,
  topFrame,
} from './crash_fingerprint';
import {
  CRASH_DELAY_MS,
  CRASH_TIME,
  CRASH_TIME_WITH_SENT_LATE,
  MAX_OBSERVED_CRASH_AGE_DAYS,
  inDiscoverRange,
} from './crash_time';
import { CRASHED_FILTER_NAMES, isCrashEvent } from './crash_rate';
import { mobileDocuments } from './documents';
import type { RESULT_COLUMNS } from './fields';
import { deviceModelOf, inValues, mobileColumn, nonEmpty, resultColumn } from './fields';
import {
  MOBILE_FILTER_VALUES,
  mobilePanelQuery,
  osMajorVersion,
  withMobileFilters,
  type MobilePanelFilters,
} from './filters';
import { isFreeze } from './freezes';
import { omitMobileFilters } from './mobile_filters';

export { CRASH_DELAY_MS };

/**
 * How far past the range the `@timestamp` filter of a query with the crashes sent late reaches: as
 * late as `CRASH_TIME_WITH_SENT_LATE` still dates a crash when it happened.
 */
export const SENT_LATE_DELAY_MS = MAX_OBSERVED_CRASH_AGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * How far back from the end of the range, at least, a group's first crash is looked for, and the
 * older releases it crashed on.
 */
export const CRASH_NEW_LOOKBACK_DAYS = 30;

export interface CrashEventsParams extends MobilePanelFilters {
  start: number;
  end: number;
}

const crashTimeOf = (): ESQLAstExpression => esql.exp(CRASH_TIME);

/** What the Crashes tab groups: crashes, or freezes (ANRs and hangs). */
export const CRASH_GROUP_KINDS = ['crashes', 'freezes'] as const;
export type CrashGroupKind = (typeof CRASH_GROUP_KINDS)[number];

/**
 * Where the `@timestamp` filter of a query of `kind` ends: `delayMs` (`CRASH_DELAY_MS`, or
 * `SENT_LATE_DELAY_MS` with the crashes sent late) past `end` for crashes, `end` for freezes,
 * which are sent as they happen.
 */
export const crashScanEnd = (
  end: number,
  kind: CrashGroupKind = 'crashes',
  delayMs: number = CRASH_DELAY_MS
): number => (kind === 'freezes' ? end : end + delayMs);

export interface CrashEventsOptions {
  /**
   * Keeps the crashes sent late, which no count has, by when they happened: still a sighting of
   * their group on their release, for whether a group is new and when it first crashed.
   */
  includeSentLate?: boolean;
  /** Crashes by default. */
  kind?: CrashGroupKind;
}

/**
 * The crashes or freezes of `logs`, each with its `crash_time`. Freezes are sent as they happen, so
 * their `crash_time` is their `@timestamp`, and none is sent late.
 */
const withCrashTimes = (
  logs: ComposerQuery,
  crashTime: ESQLColumn,
  { includeSentLate = false, kind = 'crashes' }: CrashEventsOptions
): ComposerQuery => {
  if (kind === 'freezes') {
    return logs.pipe`WHERE ${isFreeze()}`.pipe`EVAL ${crashTime} = @timestamp`;
  }
  return includeSentLate
    ? logs.pipe`WHERE ${inValues('eventName', CRASH_EVENTS)}`
        .pipe`EVAL ${crashTime} = ${esql.exp(CRASH_TIME_WITH_SENT_LATE)}`
    : logs.pipe`WHERE ${isCrashEvent()}`.pipe`EVAL ${crashTime} = ${crashTimeOf()}`;
};

/**
 * The crashes of an application, but those sent late, or its freezes, that `inRange` keeps by their
 * `crash_time`, each with its `crash_release` and `crash_os_version`, the release and OS that
 * crashed: EDOT iOS sends a crash with the resource of the next launch, which may run an update, so
 * an iOS report's own lines win. The release and OS version filters are on those.
 */
const crashesInRange = (
  { serviceName, filters = {} }: MobilePanelFilters,
  inRange: (query: ComposerQuery, crashTime: ESQLColumn) => ComposerQuery,
  options: CrashEventsOptions = {}
): ComposerQuery => {
  const crashTime = resultColumn('crashTime');
  const crashRelease = resultColumn('crashRelease');
  const logs = mobilePanelQuery(
    { serviceName, filters: omitMobileFilters(filters, CRASHED_FILTER_NAMES) },
    mobileDocuments({ indices: [OTEL_LOGS_INDEX] })
  );
  const crashes = withCrashTimes(logs, crashTime, options);
  const crashOsVersion = resultColumn('crashOsVersion');
  const query = inRange(crashes, crashTime).pipe`EVAL ${crashRelease} = ${reportRelease()},
      ${crashOsVersion} = ${reportOsVersion()}`.pipe`EVAL
      ${crashRelease} = COALESCE(${nonEmpty(crashRelease)}, ${nonEmpty(
        mobileColumn('serviceVersion')
      )}),
      ${crashOsVersion} = COALESCE(${nonEmpty(crashOsVersion)}, ${nonEmpty(
        mobileColumn('osVersion')
      )})`;
  return withMobileFilters(query, pick(filters, CRASHED_FILTER_NAMES), {
    ...MOBILE_FILTER_VALUES,
    release: () => crashRelease,
    osVersion: () => osMajorVersion(crashOsVersion),
  });
};

/** The crashes of an application that happened in `[start, end)`, as `crashesInRange` reads them. */
export const crashEvents = (
  { start, end, ...filters }: CrashEventsParams,
  options?: CrashEventsOptions
): ComposerQuery =>
  crashesInRange(
    filters,
    (query, crashTime) =>
      query.pipe`WHERE ${crashTime} >= TO_DATETIME(${{
        crash_start: new Date(start).toISOString(),
      }}) AND ${crashTime} < TO_DATETIME(${{ crash_end: new Date(end).toISOString() }})`,
    options
  );

/** The crashes, or freezes, as Discover lists them in its time range: the Crashes tab's. */
export const crashEventsInDiscoverRange = (
  filters: MobilePanelFilters,
  kind?: CrashGroupKind
): ComposerQuery =>
  crashesInRange(
    filters,
    (query, crashTime) => query.pipe`WHERE ${esql.exp(inDiscoverRange(crashTime.name))}`,
    { kind }
  );

/** How many releases the Crashes tab's picker lists, at most. */
export const CRASH_RELEASE_ROWS = 1000;

/** The crashes per `crash_release`, most first (then the higher release), for the release picker. */
export const withCrashReleaseCounts = (query: ComposerQuery): ComposerQuery =>
  query.pipe`STATS ${resultColumn('events')} = COUNT(*)
      BY ${resultColumn('release')} = ${resultColumn('crashRelease')}`.pipe`SORT ${resultColumn(
    'events'
  )} DESC, ${resultColumn('release')} DESC`.pipe`LIMIT ${CRASH_RELEASE_ROWS}`;

/**
 * The documents that show which releases ran by `end`, for `withLatestReleases` by their
 * `release_seen_at`: every document sent before `end`, and the crashes sent after it that happened
 * before it, dated when they happened. Such an EDOT iOS report counts on the release in its report,
 * or none, as its resource is the next launch's, which may run an update. Only the crashes sent
 * after `end`, a day at most, are read past their `@timestamp`, in a `FORK` branch of their own, so
 * the filters of the lookback's documents reach the index.
 */
export const withReleaseSightings = (query: ComposerQuery, end: number): ComposerQuery => {
  const releaseEnd = resultColumn('releaseEnd');
  const crashTime = resultColumn('crashTime');
  const crashRelease = resultColumn('crashRelease');
  const releaseSeenAt = resultColumn('releaseSeenAt');
  const serviceVersion = mobileColumn('serviceVersion');
  // `reportRelease` is `NULL` for a crash that isn't an iOS report, which keeps its own release.
  return query.pipe`EVAL ${releaseEnd} = TO_DATETIME(${{
    release_end: new Date(end).toISOString(),
  }})`.pipe`FORK
      (WHERE @timestamp < ${releaseEnd} | EVAL ${releaseSeenAt} = @timestamp)
      (WHERE @timestamp >= ${releaseEnd} AND ${inValues('eventName', CRASH_EVENTS)}
        | EVAL ${crashTime} = ${crashTimeOf()}
        | WHERE ${crashTime} < ${releaseEnd}
        | EVAL ${crashRelease} = ${reportRelease()}
        | EVAL ${serviceVersion} = ${sightedRelease(crashRelease, serviceVersion)},
          ${releaseSeenAt} = ${crashTime})`;
};

/** The row of `withCrashReleaseCounts`. */
export interface CrashReleaseRow {
  [RESULT_COLUMNS.release]?: string | null;
  [RESULT_COLUMNS.events]: number;
}

/** The crashes per OS name, most first, for the OS picker, as the release picker counts them. */
export const withCrashOsCounts = (query: ComposerQuery): ComposerQuery =>
  query.pipe`STATS ${resultColumn('events')} = COUNT(*)
      BY ${resultColumn('osName')} = ${mobileColumn('osName')}`.pipe`SORT ${resultColumn(
    'events'
  )} DESC, ${resultColumn('osName')}`.pipe`LIMIT ${OS_NAME_ROWS}`;

/** The row of `withCrashOsCounts`. */
export interface CrashOsRow {
  [RESULT_COLUMNS.osName]?: string | null;
  [RESULT_COLUMNS.events]: number;
}

/** The crashes per value of `value` as `column`, most first, without the crashes that have none. */
const withCrashCounts = (
  query: ComposerQuery,
  column: 'osVersion' | 'networkType',
  value: ESQLAstExpression,
  limit: number
): ComposerQuery =>
  query.pipe`STATS ${resultColumn('events')} = COUNT(*)
      BY ${resultColumn(column)} = ${value}`.pipe`WHERE ${resultColumn(column)} IS NOT NULL`
    .pipe`SORT ${resultColumn('events')} DESC, ${resultColumn(column)}`.pipe`LIMIT ${limit}`;

/**
 * The crashes per OS name and major of the OS that crashed, e.g. `iOS 18`, most first, for the
 * OS version picker, as the release picker counts them.
 */
export const withCrashOsVersionCounts = (query: ComposerQuery): ComposerQuery =>
  withCrashCounts(
    query,
    'osVersion',
    osMajorVersion(resultColumn('crashOsVersion')),
    OS_VERSION_ROWS
  );

/** The row of `withCrashOsVersionCounts`. */
export interface CrashOsVersionRow {
  [RESULT_COLUMNS.osVersion]?: string | null;
  [RESULT_COLUMNS.events]: number;
}

/**
 * The crashes per connection type of the launch that sent them, most first, for the network
 * picker, as the release picker counts them.
 */
export const withCrashNetworkCounts = (query: ComposerQuery): ComposerQuery =>
  withCrashCounts(query, 'networkType', mobileColumn('networkConnectionType'), NETWORK_TYPE_ROWS);

/** The row of `withCrashNetworkCounts`. */
export interface CrashNetworkTypeRow {
  [RESULT_COLUMNS.networkType]?: string | null;
  [RESULT_COLUMNS.events]: number;
}

/**
 * Keeps the crashes that can be in a group of one of `types`, before the costly fingerprint: a
 * computed fingerprint hashes the type, so all of its crashes have it (`null` for none), while a
 * stored one can be of any type. Only for types of crashes whose fingerprint was computed: a
 * group's computed crashes can have another type than a stored one's.
 */
export const withCrashTypes = (
  query: ComposerQuery,
  types: ReadonlyArray<string | null>
): ComposerQuery => {
  const exceptionType = mobileColumn('exceptionType');
  const named = [...new Set(types.filter((type): type is string => Boolean(type)))];
  const conditions = [
    esql.exp`${mobileColumn('exceptionFingerprint')} IS NOT NULL`,
    ...(named.length > 0 ? [inValues('exceptionType', named)] : []),
    // The fingerprint reads a missing type as an empty one.
    ...(types.some((type) => !type)
      ? [esql.exp`${exceptionType} IS NULL OR ${exceptionType} == ""`]
      : []),
  ];
  return query.pipe`WHERE ${conditions.reduce(
    (either, condition) => esql.exp`${either} OR ${condition}`
  )}`;
};

/** Adds each crash's group as `fingerprint`. */
export const withCrashFingerprint = (query: ComposerQuery): ComposerQuery =>
  query.pipe`EVAL ${resultColumn('fingerprint')} = ${crashFingerprint()}`;

/**
 * One row per crash group, the most affected users first: a device stuck in a crash loop inflates
 * the events, not the users. Freeze groups also read their latest `top_frame`, as a freeze's
 * message only says how long it lasted.
 */
export const withCrashGroupStats = (
  query: ComposerQuery,
  kind: CrashGroupKind = 'crashes'
): ComposerQuery => {
  const crashTime = resultColumn('crashTime');
  const users = resultColumn('users');
  const events = resultColumn('events');
  const stats = [
    esql.exp`${users} = COUNT_DISTINCT(${nonEmpty(mobileColumn('installationId'))})`,
    esql.exp`${events} = COUNT(*)`,
    esql.exp`${resultColumn('sessions')} = COUNT_DISTINCT(${nonEmpty(mobileColumn('sessionId'))})`,
    esql.exp`${resultColumn('firstSeen')} = MIN(${crashTime})`,
    esql.exp`${resultColumn('lastSeen')} = MAX(${crashTime})`,
    esql.exp`${resultColumn('exceptionType')} = LAST(${mobileColumn('exceptionType')}, ${crashTime})`,
    esql.exp`${resultColumn('message')} = LAST(${mobileColumn('exceptionMessage')}, ${crashTime})`,
    ...(kind === 'freezes'
      ? [esql.exp`${resultColumn('topFrame')} = LAST(${topFrame()}, ${crashTime})`]
      : []),
    esql.exp`${resultColumn('firstRelease')} = FIRST(${resultColumn('crashRelease')}, ${crashTime})`,
    esql.exp`${resultColumn('lastRelease')} = LAST(${resultColumn('crashRelease')}, ${crashTime})`,
    Builder.expression.where([esql.exp`${resultColumn('iosReports')} = COUNT(*)`, isIosReport()]),
    Builder.expression.where([
      esql.exp`${resultColumn('storedFingerprints')} = COUNT(*)`,
      esql.exp`${mobileColumn('exceptionFingerprint')} IS NOT NULL`,
    ]),
  ];
  return query.pipe`STATS ${stats} BY ${resultColumn('fingerprint')}`
    .pipe`SORT ${users} DESC, ${events} DESC`.pipe`LIMIT ${ERROR_GROUPS_ROWS}`;
};

/** The releases each of `fingerprints` crashed on, and its first crash. */
export const withCrashGroupHistory = (
  query: ComposerQuery,
  fingerprints: readonly string[]
): ComposerQuery => {
  const fingerprint = resultColumn('fingerprint');
  const isListed = Builder.expression.func.binary('in', [
    fingerprint,
    Builder.expression.list.tuple({
      values: fingerprints.map((value) => Builder.expression.literal.string(value)),
    }),
  ]);
  const crashTime = resultColumn('crashTime');
  return query.pipe`WHERE ${isListed}`.pipe`STATS
      ${resultColumn('releases')} = VALUES(${resultColumn('crashRelease')}),
      ${resultColumn('unversioned')} = COUNT(*) WHERE ${resultColumn('crashRelease')} IS NULL,
      ${resultColumn('iosReports')} = COUNT(*) WHERE ${isIosReport()},
      ${resultColumn('firstSeen')} = MIN(${crashTime}),
      ${resultColumn('firstRelease')} = FIRST(${resultColumn('crashRelease')}, ${crashTime})
    BY ${fingerprint}`.pipe`LIMIT ${fingerprints.length}`;
};

/** The row of `withCrashGroupStats`: the first crash is the range's. */
export interface CrashGroupRow {
  [RESULT_COLUMNS.fingerprint]: string;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.events]: number;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.firstSeen]: string;
  [RESULT_COLUMNS.lastSeen]: string;
  [RESULT_COLUMNS.exceptionType]?: string | null;
  [RESULT_COLUMNS.message]?: string | null;
  /** A freeze group's; empty without frames. */
  [RESULT_COLUMNS.topFrame]?: string | null;
  [RESULT_COLUMNS.firstRelease]?: string | null;
  [RESULT_COLUMNS.lastRelease]?: string | null;
  /** Crashes reported as EDOT iOS reports, whose fingerprint changes with every build. */
  [RESULT_COLUMNS.iosReports]?: number | null;
  /** Crashes whose fingerprint was stored, so of any type, rather than computed from their type. */
  [RESULT_COLUMNS.storedFingerprints]?: number | null;
}

/** The row of `withCrashGroupHistory`: one release is a string, several an array. */
export interface CrashGroupHistoryRow {
  [RESULT_COLUMNS.fingerprint]: string;
  [RESULT_COLUMNS.releases]?: string | string[] | null;
  /** Crashes without a release, which `releases` leaves out. */
  [RESULT_COLUMNS.unversioned]?: number | null;
  /** EDOT iOS reports in the lookback, which the range's crashes of the group may not have. */
  [RESULT_COLUMNS.iosReports]?: number | null;
  [RESULT_COLUMNS.firstSeen]: string;
  [RESULT_COLUMNS.firstRelease]?: string | null;
}

/** The crashes of one group. */
export const withCrashGroup = (query: ComposerQuery, fingerprint: string): ComposerQuery =>
  query.pipe`WHERE ${resultColumn('fingerprint')} == ${{ fingerprint }}`;

/** The crashes of a group whose key only a stored fingerprint can have, without fingerprinting. */
export const withStoredCrashGroup = (query: ComposerQuery, fingerprint: string): ComposerQuery =>
  query.pipe`WHERE ${mobileColumn('exceptionFingerprint')} == ${{ fingerprint }}`;

/**
 * A group's latest crash, with its stack trace and session, a freeze's duration, threshold and
 * whether it was fatal, and with `computedFingerprint` the fingerprint its type and frames compute
 * and those frames, for the one row it keeps only.
 */
export const withLatestCrash = (
  query: ComposerQuery,
  { computedFingerprint = false }: { computedFingerprint?: boolean } = {}
): ComposerQuery => {
  const latest = query.pipe`SORT ${resultColumn('crashTime')} DESC`.pipe`LIMIT 1`.pipe`EVAL
      ${resultColumn('exceptionType')} = ${mobileColumn('exceptionType')},
      ${resultColumn('message')} = ${mobileColumn('exceptionMessage')},
      ${resultColumn('stacktrace')} = ${mobileColumn('exceptionStacktrace')},
      ${resultColumn('release')} = ${resultColumn('crashRelease')},
      ${resultColumn('osVersion')} = ${resultColumn('crashOsVersion')},
      ${resultColumn('deviceModel')} = ${CRASH_BREAKDOWNS.deviceModels()},
      ${resultColumn('sessionId')} = ${nonEmpty(mobileColumn('sessionId'))},
      ${resultColumn('storedFingerprint')} = ${mobileColumn('exceptionFingerprint')},
      ${resultColumn('durationMs')} = TO_DOUBLE(${mobileColumn('errorDuration')}),
      ${resultColumn('threshold')} = TO_DOUBLE(${mobileColumn('errorThreshold')}),
      ${resultColumn('fatal')} = TO_BOOLEAN(${mobileColumn('errorFatal')}),
      ${resultColumn('reportedAt')} = @timestamp`;
  const withComputed = computedFingerprint
    ? latest.pipe`EVAL ${resultColumn('computedFingerprint')} = ${computedCrashFingerprint()},
        ${resultColumn('computedFrames')} = ${crashFrames()}`
    : latest;
  return withComputed.pipe`KEEP ${[
    resultColumn('crashTime'),
    resultColumn('reportedAt'),
    resultColumn('exceptionType'),
    resultColumn('message'),
    resultColumn('stacktrace'),
    resultColumn('release'),
    resultColumn('osVersion'),
    resultColumn('deviceModel'),
    resultColumn('sessionId'),
    resultColumn('storedFingerprint'),
    resultColumn('durationMs'),
    resultColumn('threshold'),
    resultColumn('fatal'),
    ...(computedFingerprint
      ? [resultColumn('computedFingerprint'), resultColumn('computedFrames')]
      : []),
  ]}`;
};

/** What a crash group is broken down by in its detail. */
export const CRASH_BREAKDOWNS: Readonly<
  Record<'releases' | 'osVersions' | 'deviceModels', () => ESQLAstExpression>
> = {
  releases: () => resultColumn('crashRelease'),
  osVersions: () => resultColumn('crashOsVersion'),
  deviceModels: deviceModelOf,
};

export type CrashBreakdownName = keyof typeof CRASH_BREAKDOWNS;

/** Values a breakdown shows before "Other". */
export const CRASH_BREAKDOWN_TOP = 5;

/**
 * The crashes per value of a breakdown, most first, each row with the group's crashes in all, so
 * "Other" holds every crash the top values leave out. Crashes without a value have a `null` one,
 * which can take a row: one more than the top values leaves room for it.
 */
export const withCrashBreakdown = (
  query: ComposerQuery,
  name: CrashBreakdownName
): ComposerQuery => {
  const count = resultColumn('count');
  const value = resultColumn('value');
  const total = resultColumn('total');
  return query.pipe`INLINE STATS ${total} = COUNT(*)`
    .pipe`STATS ${count} = COUNT(*), ${total} = MAX(${total}) BY ${value} = ${CRASH_BREAKDOWNS[
    name
  ]()}`.pipe`SORT ${count} DESC, ${value}`.pipe`LIMIT ${CRASH_BREAKDOWN_TOP + 1}`;
};

/** The row of `withLatestCrash`. */
export interface LatestCrashRow {
  [RESULT_COLUMNS.crashTime]: string;
  [RESULT_COLUMNS.reportedAt]: string;
  [RESULT_COLUMNS.exceptionType]?: string | null;
  [RESULT_COLUMNS.message]?: string | null;
  [RESULT_COLUMNS.stacktrace]?: string | null;
  [RESULT_COLUMNS.release]?: string | null;
  [RESULT_COLUMNS.osVersion]?: string | null;
  [RESULT_COLUMNS.deviceModel]?: string | null;
  [RESULT_COLUMNS.sessionId]?: string | null;
  /** Of a freeze, in milliseconds. */
  [RESULT_COLUMNS.durationMs]?: number | null;
  [RESULT_COLUMNS.threshold]?: number | null;
  [RESULT_COLUMNS.fatal]?: boolean | null;
  /** Set when the crash's fingerprint was stored, so its type says nothing of the group's. */
  [RESULT_COLUMNS.storedFingerprint]?: string | null;
  /** The fingerprint the crash's type and frames compute, when asked for. */
  [RESULT_COLUMNS.computedFingerprint]?: string | null;
  /** The frames that fingerprint hashes, when asked for. */
  [RESULT_COLUMNS.computedFrames]?: string | null;
}

/** The row of `withCrashBreakdown`. */
export interface CrashBreakdownRow {
  [RESULT_COLUMNS.count]: number;
  [RESULT_COLUMNS.total]: number;
  [RESULT_COLUMNS.value]?: string | null;
}
