/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLColumn } from '@elastic/esql/types';
import { pick } from 'lodash';
import { toSources, type DigitalExperienceIndices } from '../indices';
import { OTEL_LOGS_INDEX } from '../otel_data';
import { SESSIONS_LOOKBACK_DAYS } from '../sessions';
import { crashFingerprint, reportOsVersion, reportRelease, topFrame } from './crash_fingerprint';
import { CRASH_DELAY_MS, CRASH_TIME, inDiscoverRange } from './crash_time';
import { CRASHED_FILTER_NAMES, isCrashEvent } from './crash_rate';
import { mobileDocuments } from './documents';
import type { RESULT_COLUMNS } from './fields';
import { deviceModelOf, mobileColumn, nonEmpty, resultColumn } from './fields';
import {
  MOBILE_FILTER_VALUES,
  mobilePanelQuery,
  osMajorVersion,
  withMobileFilters,
  type MobilePanelFilters,
} from './filters';
import { omitMobileFilters } from './mobile_filters';
import { isFreeze } from './freezes';
import { mobileSessionDocuments } from './session_events';

export { CRASH_DELAY_MS };

/**
 * How far back from the end of the range, at least, a group's first crash is looked for, and the
 * older releases it crashed on: the days the summaries keep.
 */
export const CRASH_NEW_LOOKBACK_DAYS = SESSIONS_LOOKBACK_DAYS;

const crashTimeOf = (): ESQLAstExpression => esql.exp(CRASH_TIME);

/** What the Crashes tab groups: crashes, or freezes (ANRs and hangs). */
export const CRASH_GROUP_KINDS = ['crashes', 'freezes'] as const;
export type CrashGroupKind = (typeof CRASH_GROUP_KINDS)[number];

interface CrashEventsOptions {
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

/** The OTel logs, where crashes and freezes are: this cluster's, or those of `logs`' clusters. */
const crashLogs = (logs: string = OTEL_LOGS_INDEX): ComposerQuery =>
  mobileDocuments({ indices: toSources(logs) });

/**
 * The crashes of `logs`, but those sent late, or its freezes, that `inRange` keeps by their
 * `crash_time`, each with its `crash_release` and `crash_os_version`, the release and OS that
 * crashed: EDOT iOS sends a crash with the resource of the next launch, which may run an update, so
 * an iOS report's own lines win.
 */
const crashesInRange = (
  logs: ComposerQuery,
  inRange: (query: ComposerQuery, crashTime: ESQLColumn) => ComposerQuery,
  options: CrashEventsOptions = {}
): ComposerQuery => {
  const crashTime = resultColumn('crashTime');
  const crashRelease = resultColumn('crashRelease');
  const crashes = withCrashTimes(logs, crashTime, options);
  const crashOsVersion = resultColumn('crashOsVersion');
  return inRange(crashes, crashTime).pipe`EVAL ${crashRelease} = ${reportRelease()},
      ${crashOsVersion} = ${reportOsVersion()}`.pipe`EVAL
      ${crashRelease} = COALESCE(${nonEmpty(crashRelease)}, ${nonEmpty(
        mobileColumn('serviceVersion')
      )}),
      ${crashOsVersion} = COALESCE(${nonEmpty(crashOsVersion)}, ${nonEmpty(
        mobileColumn('osVersion')
      )})`;
};

/**
 * The crashes, or freezes, as Discover lists them in its time range: the Crashes tab's. The release
 * and OS version filters are on the release and OS that crashed, as the crash group summaries keep
 * them; the other filters on the crash's own fields.
 */
export const crashEventsInDiscoverRange = (
  { serviceName, filters = {} }: MobilePanelFilters,
  kind?: CrashGroupKind
): ComposerQuery => {
  const crashes = crashesInRange(
    mobilePanelQuery(
      { serviceName, filters: omitMobileFilters(filters, CRASHED_FILTER_NAMES) },
      crashLogs()
    ),
    (query, crashTime) => query.pipe`WHERE ${esql.exp(inDiscoverRange(crashTime.name))}`,
    { kind }
  );
  return withMobileFilters(crashes, pick(filters, CRASHED_FILTER_NAMES), {
    ...MOBILE_FILTER_VALUES,
    release: () => resultColumn('crashRelease'),
    osVersion: () => osMajorVersion(resultColumn('crashOsVersion')),
  });
};

/**
 * The crashes, or freezes, of one session, as `crashesInRange` reads them; its id matched in any
 * case, as EDOT iOS writes it in uppercase in crash reports.
 */
export const sessionCrashEvents = (
  session: { serviceName: string; sessionId: string },
  { logs }: Pick<DigitalExperienceIndices, 'logs'>,
  kind?: CrashGroupKind
): ComposerQuery =>
  crashesInRange(mobileSessionDocuments(session, crashLogs(logs)), (query) => query, { kind });

/** Whether `column` is one of `values`. */
const isOneOf = (column: ESQLColumn, values: readonly string[]): ESQLAstExpression =>
  Builder.expression.func.binary('in', [
    column,
    Builder.expression.list.tuple({
      values: values.map((value) => Builder.expression.literal.string(value)),
    }),
  ]);

/** The row of `crashGroupLabelsQuery`. */
export interface CrashGroupLabelsRow {
  [RESULT_COLUMNS.fingerprint]: string;
  [RESULT_COLUMNS.message]?: string | null;
  /** Empty without frames. */
  [RESULT_COLUMNS.topFrame]?: string | null;
}

/** A listed group's latest crash, as its summary has it. */
export interface CrashGroupLatest {
  fingerprint: string;
  sessionId: string;
  /** Its `crash_time`, in milliseconds. */
  lastTime: number;
}

/** The summaries lowercase a session id; EDOT iOS sends it in uppercase. */
const sessionIdCases = (id: string): string[] => [
  ...new Set([id, id.toLowerCase(), id.toUpperCase()]),
];

const and = (left: ESQLAstExpression, right: ESQLAstExpression): ESQLAstExpression =>
  Builder.expression.func.binary('and', [left, right]);

/**
 * Whether a crash is `group`'s latest one, or one before it in its session: its millisecond
 * `lastTime` bounds a `crash_time` that may have nanoseconds.
 */
const isUpToLatestCrashOf = (
  crashTime: ESQLColumn,
  { fingerprint, sessionId, lastTime }: CrashGroupLatest
): ESQLAstExpression =>
  and(
    and(
      Builder.expression.func.binary('==', [
        resultColumn('fingerprint'),
        Builder.expression.literal.string(fingerprint),
      ]),
      isOneOf(mobileColumn('sessionId'), sessionIdCases(sessionId))
    ),
    Builder.expression.func.binary('<', [
      crashTime,
      Builder.expression.func.call('TO_DATETIME', [
        Builder.expression.literal.string(new Date(lastTime + 1).toISOString()),
      ]),
    ])
  );

/**
 * The message and top frame of each of `groups`, its latest crash's, which its summary names by
 * session and time. The summaries keep no application text, so it is read here, with the user's
 * access to the raw logs. Only the groups' latest sessions are read and fingerprinted (a term
 * filter on their ids), a few records per group rather than every crash of the range.
 */
export const crashGroupLabelsQuery = ({
  indices,
  serviceName,
  groups,
  kind,
}: {
  /** The logs of the clusters the request searches. */
  indices: Pick<DigitalExperienceIndices, 'logs'>;
  serviceName: string;
  groups: readonly CrashGroupLatest[];
  kind?: CrashGroupKind;
}): ComposerQuery => {
  const ids = [...new Set(groups.flatMap(({ sessionId }) => sessionIdCases(sessionId)))];
  const logs = crashLogs(indices.logs).pipe`WHERE ${mobileColumn('serviceName')} == ${{
    service_name: serviceName,
  }}`.pipe`WHERE ${isOneOf(mobileColumn('sessionId'), ids)}`;
  const crashTime = resultColumn('crashTime');
  const isLatest = groups
    .map((group) => isUpToLatestCrashOf(crashTime, group))
    .reduce((left, right) => Builder.expression.func.binary('or', [left, right]));
  return withCrashFingerprint(crashesInRange(logs, (query) => query, { kind }))
    .pipe`WHERE ${isLatest}`.pipe`STATS
      ${resultColumn('message')} = LAST(${mobileColumn('exceptionMessage')}, ${crashTime}),
      ${resultColumn('topFrame')} = LAST(${topFrame()}, ${crashTime})
    BY ${resultColumn('fingerprint')}`.pipe`LIMIT ${groups.length}`;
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
  /** The latest crash's session, which `crashGroupLabelsQuery` reads its message and frame from. */
  [RESULT_COLUMNS.sessionId]?: string | null;
  [RESULT_COLUMNS.firstRelease]?: string | null;
  [RESULT_COLUMNS.lastRelease]?: string | null;
  /** Sessions with an EDOT iOS report of the group, whose fingerprint changes with every build. */
  [RESULT_COLUMNS.iosReports]?: number | null;
  /** Sessions with a React Native JavaScript error of the group. */
  [RESULT_COLUMNS.javascriptCrashes]?: number | null;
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

/** The crashes of one group. */
export const withCrashGroup = (query: ComposerQuery, fingerprint: string): ComposerQuery =>
  query.pipe`WHERE ${resultColumn('fingerprint')} == ${{ fingerprint }}`;

/** The crashes of a group whose key only a stored fingerprint can have, without fingerprinting. */
export const withStoredCrashGroup = (query: ComposerQuery, fingerprint: string): ComposerQuery =>
  query.pipe`WHERE ${mobileColumn('exceptionFingerprint')} == ${{ fingerprint }}`;

/**
 * A group's latest crash, with its stack trace and session, and a freeze's duration, threshold and
 * whether it was fatal.
 */
export const withLatestCrash = (query: ComposerQuery): ComposerQuery =>
  query.pipe`SORT ${resultColumn('crashTime')} DESC`.pipe`LIMIT 1`.pipe`EVAL
      ${resultColumn('exceptionType')} = ${mobileColumn('exceptionType')},
      ${resultColumn('message')} = ${mobileColumn('exceptionMessage')},
      ${resultColumn('stacktrace')} = ${mobileColumn('exceptionStacktrace')},
      ${resultColumn('release')} = ${resultColumn('crashRelease')},
      ${resultColumn('osVersion')} = ${resultColumn('crashOsVersion')},
      ${resultColumn('deviceModel')} = ${deviceModelOf()},
      ${resultColumn('sessionId')} = ${nonEmpty(mobileColumn('sessionId'))},
      ${resultColumn('durationMs')} = TO_DOUBLE(${mobileColumn('errorDuration')}),
      ${resultColumn('threshold')} = TO_DOUBLE(${mobileColumn('errorThreshold')}),
      ${resultColumn('fatal')} = TO_BOOLEAN(${mobileColumn('errorFatal')}),
      ${resultColumn('reportedAt')} = @timestamp`.pipe`KEEP ${[
    resultColumn('crashTime'),
    resultColumn('reportedAt'),
    resultColumn('exceptionType'),
    resultColumn('message'),
    resultColumn('stacktrace'),
    resultColumn('release'),
    resultColumn('osVersion'),
    resultColumn('deviceModel'),
    resultColumn('sessionId'),
    resultColumn('durationMs'),
    resultColumn('threshold'),
    resultColumn('fatal'),
  ]}`;

/** What a crash group is broken down by in its detail. */
export type CrashBreakdownName = 'releases' | 'osVersions' | 'deviceModels';

/** Values a breakdown shows before "Other". */
export const CRASH_BREAKDOWN_TOP = 5;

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
}

/** A row of a crash group's breakdown: a value's crashes, and the group's. */
export interface CrashBreakdownRow {
  [RESULT_COLUMNS.count]: number;
  [RESULT_COLUMNS.total]: number;
  [RESULT_COLUMNS.value]?: string | null;
}
