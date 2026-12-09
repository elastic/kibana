/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type {
  ESQLAstExpression,
  ESQLBinaryExpression,
  ESQLColumn,
  ESQLFunction,
  ESQLSingleAstItem,
} from '@elastic/esql/types';
import { MOBILE_PLATFORM } from '../application_source';
import { startOfDayIn } from '../time_zone';
import type { HistogramInterval } from '../types/applications';
import {
  FREEZE_KINDS,
  RESULT_COLUMNS,
  deviceModelOf,
  mobileColumn,
  nonEmpty,
  normalizedSessionId,
  resultColumn,
  sessionsStat,
} from './fields';
import type { FreezeKind } from './fields';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

/** Google Play's bad behavior threshold: the share of daily users with a user-perceived ANR. */
export const ANR_RATE_THRESHOLD = 0.0047;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ranges this long or longer get a daily ANR rate, as Google Play's; shorter ones a single rate. */
export const MIN_DAILY_ANR_RANGE_MS = 2 * DAY_MS;

export const ANR_RATE_INTERVAL: HistogramInterval = { value: 1, unit: 'd' };

/**
 * Users a day needs to count in a daily ANR rate, overall or of a device model: one ANR among a
 * handful of users would swing the average.
 */
export const MIN_DAY_USERS = 10;

/** The day buckets, by their start, that a time range covers whole: `[start, end)`. */
export interface CompleteDays {
  start: number;
  end: number;
}

/**
 * The days `[start, end)` covers whole in `timeZone`: from `start` to the midnight that starts
 * `end`'s day, as the buckets start at local midnight and a day lasts 23 or 25 hours when the
 * clocks change.
 */
export const completeDaysOf = (start: number, end: number, timeZone: string): CompleteDays => ({
  start,
  end: startOfDayIn(end, timeZone),
});

/** Whether the day bucket starting at `timestamp` is one of `days`. */
export const isCompleteDay = (timestamp: number, { start, end }: CompleteDays): boolean =>
  timestamp >= start && timestamp < end;

/** Google Play's bad behavior threshold for a single phone model. */
export const DEVICE_ANR_RATE_THRESHOLD = 0.08;

/**
 * Users a share of them needs over the range: the ANR rate of a range shorter than
 * `MIN_DAILY_ANR_RANGE_MS`, overall or of a device model, and the iOS users with a hang.
 */
export const MIN_RANGE_USERS = 20;

/** Sessions the share of iOS sessions with a hang needs over the range, as a release's freeze rate. */
export const MIN_RANGE_SESSIONS = 100;

/**
 * How far before the end of the range an application's freezes show its SDK reports them: without
 * one, its freeze rates would read 0% for an SDK that can't detect freezes.
 */
export const FREEZE_REPORTS_LOOKBACK_MS = 30 * DAY_MS;

/** How many device models the device table lists, the most users first. */
export const TOP_DEVICE_MODELS = 10;

/** The hang duration bins that end, shortest first, each up to `endMs`. */
export const BOUNDED_HANG_BINS = [
  { bin: 'under_1s', endMs: 1_000 },
  { bin: '1s_to_2s', endMs: 2_000 },
  { bin: '2s_to_5s', endMs: 5_000 },
] as const;

/** The bin of the hangs longer than every bounded bin. */
const LONGEST_HANG_BIN = '5s_and_over';

export type HangDurationBin = (typeof BOUNDED_HANG_BINS)[number]['bin'] | typeof LONGEST_HANG_BIN;

/** Every hang duration bin, shortest first. */
export const HANG_DURATION_BINS: readonly HangDurationBin[] = [
  ...BOUNDED_HANG_BINS.map(({ bin }) => bin),
  LONGEST_HANG_BIN,
];

/**
 * The kind of a document, read as a string, as any other stream can map `elastic.error.kind` as
 * another type, and ES|QL rejects the whole query on a field mapped as two types unless converted.
 */
const errorKindOf = (): ESQLFunction =>
  Builder.expression.func.call('TO_STRING', [mobileColumn('errorKind')]);

/** Whether a document is a freeze: an ANR or a hang. Not a crash, which has its own event name. */
export const isFreeze = (kind: ESQLAstExpression = errorKindOf()): ESQLBinaryExpression =>
  Builder.expression.func.binary('in', [
    kind,
    Builder.expression.list.tuple({
      values: Object.values(FREEZE_KINDS).map((freezeKind) =>
        Builder.expression.literal.string(freezeKind)
      ),
    }),
  ]);

/** Whether a document is a freeze of `kind`, its kind read as `isFreeze` reads it. */
export const isFreezeOfKind = (kind: FreezeKind): ESQLAstExpression =>
  esql.exp`${errorKindOf()} == ${kind}`;

/** An ANR the user could see, or one from an SDK that doesn't tell. */
const isUserPerceivedAnr = (): ESQLAstExpression =>
  esql.exp`${isFreezeOfKind(FREEZE_KINDS.anr)} AND COALESCE(TO_BOOLEAN(${mobileColumn(
    'errorUserPerceived'
  )}), true)`;

/**
 * The freezes per time bucket and kind, in the request's `time_zone`. `BUCKET` names `@timestamp`,
 * which `unmapped_fields` nullifies for a user who can read no logs; `TBUCKET`'s implicit one
 * would fail the query.
 */
export const withFreezeSeries = (
  query: ComposerQuery,
  interval: HistogramInterval
): ComposerQuery => {
  const bucket = resultColumn('bucket');
  const kind = resultColumn('kind');
  return query.pipe`EVAL ${kind} = ${errorKindOf()}`.pipe`WHERE ${isFreeze(kind)}`
    .pipe`STATS ${resultColumn('freezes')} = COUNT(*)
      BY ${bucket} = BUCKET(@timestamp, ${toEsqlDuration(interval)}), ${kind}`
    .pipe`SORT ${bucket} ASC`.pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

type FreezeSessionsColumn = 'androidSessions' | 'iosSessions' | 'anrSessions' | 'hangSessions';

/** Per kind of freeze: the platform whose SDK reports it, and the columns of their sessions. */
const FREEZE_SESSIONS = {
  anr: {
    platform: MOBILE_PLATFORM.android,
    platformSessions: 'androidSessions',
    freezeSessions: 'anrSessions',
  },
  hang: {
    platform: MOBILE_PLATFORM.ios,
    platformSessions: 'iosSessions',
    freezeSessions: 'hangSessions',
  },
} as const satisfies Record<
  FreezeKind,
  { platform: string; platformSessions: FreezeSessionsColumn; freezeSessions: FreezeSessionsColumn }
>;

/** Whether an application's SDKs reported each kind of freeze: ANRs on Android, hangs on iOS. */
export type FreezeReports = Readonly<Record<FreezeKind, boolean>>;

const reportedKinds = (reports: FreezeReports): FreezeKind[] =>
  Object.values(FREEZE_KINDS).filter((kind) => reports[kind]);

/**
 * The kind of `kinds` when it's the only one: only then are its platform's sessions counted apart,
 * as with both kinds they're every session. An aggregation filtered on every document costs about
 * as much as all the other release stats.
 */
const onlyKindOf = (kinds: readonly FreezeKind[]): FreezeKind | undefined =>
  kinds.length === 1 ? kinds[0] : undefined;

const sessionsWhere = (
  column: FreezeSessionsColumn,
  condition: ESQLAstExpression
): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn(column)} = COUNT_DISTINCT(${normalizedSessionId()})`,
    condition,
  ]);

/**
 * Distinct sessions (`session.id`, case-insensitive) with each reported kind of freeze, as `STATS`
 * fields, and those of its platform when it's the only kind reported: a freeze rate counts only the
 * platforms whose SDK reports their freezes.
 */
export const freezeSessionStats = (reports: FreezeReports): ESQLSingleAstItem[] => {
  const kinds = reportedKinds(reports);
  const onlyKind = onlyKindOf(kinds);
  const platformStats = onlyKind
    ? [
        sessionsWhere(
          FREEZE_SESSIONS[onlyKind].platformSessions,
          esql.exp`${resultColumn('platform')} == ${FREEZE_SESSIONS[onlyKind].platform}`
        ),
      ]
    : [];
  return [
    ...platformStats,
    ...kinds.map((kind) =>
      sessionsWhere(FREEZE_SESSIONS[kind].freezeSessions, isFreezeOfKind(kind))
    ),
  ];
};

export interface FreezeSessionsRow {
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.androidSessions]?: number;
  [RESULT_COLUMNS.iosSessions]?: number;
  [RESULT_COLUMNS.anrSessions]?: number;
  [RESULT_COLUMNS.hangSessions]?: number;
}

/**
 * The sessions of the platforms whose SDK reported a freeze of its kind (ANRs on Android, hangs
 * on iOS), and those of them with one, from a row of `freezeSessionStats` of the same `reports`.
 */
export const reportedFreezeSessions = (
  row: FreezeSessionsRow,
  reports: FreezeReports
): { sessions: number; freezeSessions: number } => {
  const kinds = reportedKinds(reports);
  if (kinds.length === 0) {
    return { sessions: 0, freezeSessions: 0 };
  }
  const countOf = (column: FreezeSessionsColumn | 'sessions'): number =>
    row[RESULT_COLUMNS[column]] ?? 0;
  const onlyKind = onlyKindOf(kinds);
  return {
    sessions: countOf(onlyKind ? FREEZE_SESSIONS[onlyKind].platformSessions : 'sessions'),
    // A session runs on one platform, so its ANRs and hangs don't overlap
    freezeSessions: kinds.reduce(
      (total, kind) => total + countOf(FREEZE_SESSIONS[kind].freezeSessions),
      0
    ),
  };
};

const installationIdOf = (): ESQLAstExpression => nonEmpty(mobileColumn('installationId'));

/** The Android documents, each with the user of a user-perceived ANR, null for any other. */
const androidWithAnrUsers = (query: ComposerQuery): ComposerQuery =>
  query.pipe`WHERE ${resultColumn('platform')} == ${MOBILE_PLATFORM.android}`
    .pipe`EVAL ${resultColumn(
    'anrUser'
  )} = CASE(${isUserPerceivedAnr()}, ${installationIdOf()}, null)`;

/** The users, and those with a user-perceived ANR, over `androidWithAnrUsers`. */
const anrRateStats = (): ESQLAstExpression[] => [
  esql.exp`${resultColumn('users')} = COUNT_DISTINCT(${installationIdOf()})`,
  esql.exp`${resultColumn('anrUsers')} = COUNT_DISTINCT(${resultColumn('anrUser')})`,
];

/**
 * The Android users, and those with a user-perceived ANR, per day in the request's `time_zone` when
 * `daily`, or over the whole range.
 */
export const withAnrRates = (query: ComposerQuery, daily: boolean): ComposerQuery => {
  const android = androidWithAnrUsers(query);
  if (!daily) {
    return android.pipe`STATS ${anrRateStats()}`;
  }
  const bucket = resultColumn('bucket');
  return android.pipe`STATS ${anrRateStats()} BY ${bucket} = BUCKET(@timestamp, ${toEsqlDuration(
    ANR_RATE_INTERVAL
  )})`.pipe`SORT ${bucket} ASC`.pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

/** The iOS users and sessions, and those with a hang, over the range. */
export const withHangRates = (query: ComposerQuery): ComposerQuery => {
  const isHang = isFreezeOfKind(FREEZE_KINDS.hang);
  return query.pipe`WHERE ${resultColumn('platform')} == ${MOBILE_PLATFORM.ios}`.pipe`STATS ${[
    esql.exp`${resultColumn('users')} = COUNT_DISTINCT(${installationIdOf()})`,
    sessionsStat(),
    Builder.expression.where([
      esql.exp`${resultColumn('hangUsers')} = COUNT_DISTINCT(${installationIdOf()})`,
      isHang,
    ]),
    Builder.expression.where([
      esql.exp`${resultColumn('hangSessions')} = COUNT_DISTINCT(${normalizedSessionId()})`,
      isHang,
    ]),
  ]}`;
};

/**
 * Per device model, `rate`, the average of the daily rates of its days of `days` with
 * `MIN_DAY_USERS`, in the request's `time_zone`, `NULL` without one, and its daily users and users
 * with a user-perceived ANR averaged over those same days, or over all of them without one.
 */
const withDailyDeviceAnrRates = (
  query: ComposerQuery,
  { start, end }: CompleteDays
): ComposerQuery => {
  const users = resultColumn('users');
  const anrUsers = resultColumn('anrUsers');
  const ratedUsers = resultColumn('ratedUsers');
  const ratedAnrUsers = resultColumn('ratedAnrUsers');
  const deviceModel = resultColumn('deviceModel');
  const bucket = resultColumn('bucket');
  const rate = resultColumn('rate');
  const day = toEsqlDuration(ANR_RATE_INTERVAL);
  const isRated = esql.exp`${rate} IS NOT NULL`;
  return (
    query.pipe`STATS ${anrRateStats()}
    BY ${bucket} = BUCKET(@timestamp, ${day}), ${deviceModel} = ${deviceModelOf()}`
      .pipe`WHERE ${deviceModel} IS NOT NULL
      AND ${bucket} >= TO_DATETIME(${{ range_start: new Date(start).toISOString() }})
      AND ${bucket} < TO_DATETIME(${{ range_end: new Date(end).toISOString() }})`
      // Clamped, as the COUNT_DISTINCT estimates can put the ANR users above the users
      .pipe`EVAL ${rate} = CASE(${users} >= ${MIN_DAY_USERS}, LEAST(TO_DOUBLE(${anrUsers}) / ${users}, 1.0), NULL)`
      .pipe`STATS ${[
      Builder.expression.where([esql.exp`${ratedUsers} = AVG(${users})`, isRated]),
      Builder.expression.where([esql.exp`${ratedAnrUsers} = AVG(${anrUsers})`, isRated]),
      esql.exp`${users} = AVG(${users})`,
      esql.exp`${anrUsers} = AVG(${anrUsers})`,
      esql.exp`${rate} = AVG(${rate})`,
    ]} BY ${deviceModel}`
      .pipe`EVAL ${users} = COALESCE(${ratedUsers}, ${users}), ${anrUsers} = COALESCE(${ratedAnrUsers}, ${anrUsers})`
      .pipe`DROP ${ratedUsers}, ${ratedAnrUsers}`
  );
};

/**
 * The Android device models with the most users, and their users with a user-perceived ANR: over
 * the range, or per day of `daily` and averaged, as Google Play's per-model rate is a share of
 * daily users.
 */
export const withDeviceAnrRates = (query: ComposerQuery, daily?: CompleteDays): ComposerQuery => {
  const users = resultColumn('users');
  const deviceModel = resultColumn('deviceModel');
  const android = androidWithAnrUsers(query);
  const byModel = daily
    ? withDailyDeviceAnrRates(android, daily)
    : android.pipe`STATS ${anrRateStats()} BY ${deviceModel} = ${deviceModelOf()}`
        .pipe`WHERE ${deviceModel} IS NOT NULL`;
  return byModel.pipe`SORT ${users} DESC, ${deviceModel} ASC`.pipe`LIMIT ${TOP_DEVICE_MODELS}`;
};

/** The application's ANRs and hangs, counted to tell whether its SDKs report them. */
export const withFreezeReports = (query: ComposerQuery): ComposerQuery =>
  query.pipe`STATS ${[
    Builder.expression.where([
      esql.exp`${resultColumn('anrs')} = COUNT(*)`,
      isFreezeOfKind(FREEZE_KINDS.anr),
    ]),
    Builder.expression.where([
      esql.exp`${resultColumn('hangs')} = COUNT(*)`,
      isFreezeOfKind(FREEZE_KINDS.hang),
    ]),
  ]}`;

/** The bin of a duration in milliseconds: the first bounded bin it's shorter than, or the longest. */
const durationBinOf = (durationMs: ESQLColumn): ESQLFunction =>
  Builder.expression.func.call('CASE', [
    ...BOUNDED_HANG_BINS.flatMap(({ bin, endMs }) => [
      esql.exp`${durationMs} < ${endMs}`,
      Builder.expression.literal.string(bin),
    ]),
    Builder.expression.literal.string(LONGEST_HANG_BIN),
  ]);

/**
 * How many hangs that report their duration fall in each bin, per hang threshold. The duration and
 * threshold are read with `TO_DOUBLE`, as any stream can map them as another type.
 */
export const withHangDurations = (query: ComposerQuery): ComposerQuery => {
  const durationMs = resultColumn('durationMs');
  return query.pipe`WHERE ${isFreezeOfKind(FREEZE_KINDS.hang)}`
    .pipe`EVAL ${durationMs} = TO_DOUBLE(${mobileColumn('errorDuration')})`
    .pipe`WHERE ${durationMs} >= 0`.pipe`STATS ${resultColumn('hangs')} = COUNT(*)
      BY ${resultColumn('durationBin')} = ${durationBinOf(durationMs)},
        ${resultColumn('threshold')} = TO_DOUBLE(${mobileColumn('errorThreshold')})`
    .pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

export interface FreezeSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.kind]: FreezeKind;
  [RESULT_COLUMNS.freezes]: number;
}

export interface AnrRateRow {
  /** Only on a daily row. */
  [RESULT_COLUMNS.bucket]?: string;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.anrUsers]: number;
}

export interface HangRateRow {
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.hangUsers]: number;
  [RESULT_COLUMNS.hangSessions]: number;
}

export interface DeviceAnrRateRow {
  [RESULT_COLUMNS.deviceModel]: string;
  /** Daily averages on a daily row. */
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.anrUsers]: number;
  /** Only on a daily row; null without a day of `MIN_DAY_USERS`. */
  [RESULT_COLUMNS.rate]?: number | null;
}

export interface FreezeReportsRow {
  [RESULT_COLUMNS.anrs]: number;
  [RESULT_COLUMNS.hangs]: number;
}

export interface HangDurationRow {
  [RESULT_COLUMNS.durationBin]: HangDurationBin;
  /** Null for hangs from an SDK that doesn't report its threshold. */
  [RESULT_COLUMNS.threshold]?: number | null;
  [RESULT_COLUMNS.hangs]: number;
}
