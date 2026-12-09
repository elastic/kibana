/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLColumn } from '@elastic/esql/types';
import { OTEL_LOGS_INDEX } from '../otel_data';
import {
  computedCrashFingerprint,
  crashFingerprint,
  crashFrames,
  reportOsVersion,
  reportRelease,
} from './crash_fingerprint';
import { CRASH_DELAY_MS, CRASH_TIME, inDiscoverRange } from './crash_time';
import { isCrashEvent } from './crash_rate';
import { mobileDocuments } from './documents';
import type { RESULT_COLUMNS } from './fields';
import { deviceModelOf, inValues, mobileColumn, nonEmpty, resultColumn } from './fields';
import { mobilePanelQuery, type MobilePanelFilters } from './filters';
import { isFreeze } from './freezes';

export { CRASH_DELAY_MS };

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
 * Where the `@timestamp` filter of a query of `kind` ends: `CRASH_DELAY_MS` past `end` for crashes,
 * `end` for freezes, which are sent as they happen.
 */
export const crashScanEnd = (end: number, kind: CrashGroupKind = 'crashes'): number =>
  kind === 'freezes' ? end : end + CRASH_DELAY_MS;

export interface CrashEventsOptions {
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
  { kind = 'crashes' }: CrashEventsOptions
): ComposerQuery =>
  kind === 'freezes'
    ? logs.pipe`WHERE ${isFreeze()}`.pipe`EVAL ${crashTime} = @timestamp`
    : logs.pipe`WHERE ${isCrashEvent()}`.pipe`EVAL ${crashTime} = ${crashTimeOf()}`;

/**
 * The crashes of an application, but those sent late, or its freezes, that `inRange` keeps by their
 * `crash_time`, each with its `crash_release` and `crash_os_version`, the release and OS that
 * crashed: EDOT iOS sends a crash with the resource of the next launch, which may run an update, so
 * an iOS report's own lines win. The release filter is on `crash_release`.
 */
const crashesInRange = (
  { release, ...filters }: MobilePanelFilters,
  inRange: (query: ComposerQuery, crashTime: ESQLColumn) => ComposerQuery,
  options: CrashEventsOptions = {}
): ComposerQuery => {
  const crashTime = resultColumn('crashTime');
  const crashRelease = resultColumn('crashRelease');
  const logs = mobilePanelQuery(filters, mobileDocuments({ indices: [OTEL_LOGS_INDEX] }));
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
  return release ? query.pipe`WHERE ${crashRelease} == ${{ release }}` : query;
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

/** The row of `mobileCrashGroupsQuery`: the first crash is the range's. */
export interface CrashGroupRow {
  [RESULT_COLUMNS.fingerprint]: string;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.events]: number;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.firstSeen]: string;
  [RESULT_COLUMNS.lastSeen]: string;
  [RESULT_COLUMNS.exceptionType]?: string | null;
  [RESULT_COLUMNS.message]?: string | null;
  /** Empty without frames. */
  [RESULT_COLUMNS.topFrame]?: string | null;
  [RESULT_COLUMNS.firstRelease]?: string | null;
  [RESULT_COLUMNS.lastRelease]?: string | null;
  /** Sessions with an EDOT iOS report of the group, whose fingerprint changes with every build. */
  [RESULT_COLUMNS.iosReports]?: number | null;
}

/** The row of `mobileCrashGroupHistoryQuery`: one release is a string, several an array. */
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

/** The row of `mobileCrashReleasesQuery`. */
export interface CrashReleaseRow {
  [RESULT_COLUMNS.release]?: string | null;
  [RESULT_COLUMNS.events]: number;
}

/** The row of `mobileCrashOsNamesQuery`. */
export interface CrashOsRow {
  [RESULT_COLUMNS.osName]?: string | null;
  [RESULT_COLUMNS.events]: number;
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
