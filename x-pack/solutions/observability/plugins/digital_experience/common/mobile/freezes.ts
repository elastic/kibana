/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLBinaryExpression, ESQLFunction } from '@elastic/esql/types';
import { MOBILE_PLATFORM } from '../application_source';
import type { HistogramInterval } from '../types/applications';
import { FREEZE_KINDS, deviceModelOf, mobileColumn, resultColumn } from './fields';
import type { FreezeKind, RESULT_COLUMNS } from './fields';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

/** Google Play's bad behavior threshold: the share of daily users with a user-perceived ANR. */
export const ANR_RATE_THRESHOLD = 0.0047;

/** Google Play's bad behavior threshold on a single phone model. */
export const DEVICE_ANR_RATE_THRESHOLD = 0.08;

/** Users a device model needs in the range to show an ANR rate. */
export const MIN_DEVICE_USERS = 20;

/** How many device models the device table lists, the most users first. */
export const TOP_DEVICE_MODELS = 10;

/** Ranges this long or longer get a daily ANR rate, as Google Play's; shorter ones a single rate. */
export const MIN_DAILY_ANR_RANGE_MS = 2 * 24 * 60 * 60 * 1000;

export const ANR_RATE_INTERVAL: HistogramInterval = { value: 1, unit: 'd' };

/** The bins of the hang durations, each up to its `endMs`, the last without an end. */
export const HANG_DURATION_BINS = [
  { bin: 'under_1s', endMs: 1_000 },
  { bin: '1s_to_2s', endMs: 2_000 },
  { bin: '2s_to_5s', endMs: 5_000 },
  { bin: '5s_and_over', endMs: undefined },
] as const;

export type HangDurationBin = (typeof HANG_DURATION_BINS)[number]['bin'];

/**
 * The kind of a document, read as a string, as any other stream can map `elastic.error.kind` as
 * another type, and ES|QL rejects the whole query on a field mapped as two types unless converted.
 */
const errorKindOf = (): ESQLFunction =>
  Builder.expression.func.call('TO_STRING', [mobileColumn('errorKind')]);

/**
 * Whether a document is a freeze: an ANR or a hang. Not a crash, which has its own event name.
 * `kind` is the document's kind, or a column already evaluated to it.
 */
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

const onPlatform = (query: ComposerQuery, platform: string): ComposerQuery =>
  query.pipe`WHERE ${resultColumn('platform')} == ${platform}`;

/** The Android documents, each with the user of a user-perceived ANR, null for any other. */
const androidWithAnrUsers = (query: ComposerQuery): ComposerQuery =>
  onPlatform(query, MOBILE_PLATFORM.android).pipe`EVAL ${resultColumn(
    'anrUser'
  )} = CASE(${isUserPerceivedAnr()}, ${mobileColumn('installationId')}, null)`;

/** The users, and those with a user-perceived ANR, over `androidWithAnrUsers`. */
const anrRateStats = (): ESQLAstExpression[] => [
  esql.exp`${resultColumn('users')} = COUNT_DISTINCT(${mobileColumn('installationId')})`,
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
  const installationId = mobileColumn('installationId');
  const sessionId = mobileColumn('sessionId');
  const isHang = isFreezeOfKind(FREEZE_KINDS.hang);
  return onPlatform(query, MOBILE_PLATFORM.ios).pipe`STATS
      ${resultColumn('users')} = COUNT_DISTINCT(${installationId}),
      ${resultColumn('sessions')} = COUNT_DISTINCT(${sessionId}),
      ${resultColumn('hangUsers')} = COUNT_DISTINCT(${installationId}) WHERE ${isHang},
      ${resultColumn('hangSessions')} = COUNT_DISTINCT(${sessionId}) WHERE ${isHang}`;
};

/** The Android device models with the most users, and their users with a user-perceived ANR. */
export const withDeviceAnrRates = (query: ComposerQuery): ComposerQuery => {
  const users = resultColumn('users');
  const deviceModel = resultColumn('deviceModel');
  return androidWithAnrUsers(query)
    .pipe`STATS ${anrRateStats()} BY ${deviceModel} = ${deviceModelOf()}`
    .pipe`WHERE ${deviceModel} IS NOT NULL`.pipe`SORT ${users} DESC, ${deviceModel} ASC`
    .pipe`LIMIT ${TOP_DEVICE_MODELS}`;
};

/** The bin of a duration in milliseconds, as `CASE(duration < end, bin, …, last bin)`. */
const durationBinOf = (duration: ESQLAstExpression): ESQLFunction =>
  Builder.expression.func.call(
    'CASE',
    HANG_DURATION_BINS.flatMap(({ bin, endMs }) =>
      endMs === undefined
        ? [Builder.expression.literal.string(bin)]
        : [
            Builder.expression.func.binary('<', [
              duration,
              Builder.expression.literal.integer(endMs),
            ]),
            Builder.expression.literal.string(bin),
          ]
    )
  );

/** How many hangs that report their duration fall in each bin, per hang threshold. */
export const withHangDurations = (query: ComposerQuery): ComposerQuery => {
  const durationMs = resultColumn('durationMs');
  return query.pipe`WHERE ${isFreezeOfKind(FREEZE_KINDS.hang)}`
    .pipe`EVAL ${durationMs} = TO_DOUBLE(${mobileColumn('errorDuration')})`
    .pipe`WHERE ${durationMs} >= 0`.pipe`STATS ${resultColumn('hangs')} = COUNT(*)
      BY ${resultColumn('durationBin')} = ${durationBinOf(durationMs)},
        ${resultColumn('threshold')} = TO_DOUBLE(${mobileColumn('errorThreshold')})`
    .pipe`LIMIT ${MAX_SERIES_ROWS}`;
};

/** Adds the session of each freeze, null for any other document, for `freezeStats`. */
export const withFreezeSessions = (query: ComposerQuery): ComposerQuery =>
  query.pipe`EVAL ${resultColumn('freezeSession')} = CASE(${isFreeze()}, ${mobileColumn(
    'sessionId'
  )}, null)`;

/** The sessions with a freeze, over `withFreezeSessions`. */
export const freezeStats = (): ESQLAstExpression[] => [
  esql.exp`${resultColumn('freezeSessions')} = COUNT_DISTINCT(${resultColumn('freezeSession')})`,
];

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
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.anrUsers]: number;
}

export interface HangDurationRow {
  [RESULT_COLUMNS.durationBin]: HangDurationBin;
  /** Null for hangs from an SDK that doesn't report its threshold. */
  [RESULT_COLUMNS.threshold]?: number | null;
  [RESULT_COLUMNS.hangs]: number;
}

/** The column of `freezeStats`. Optional: ES|QL drops a column that is null in every row. */
export interface FreezeStats {
  [RESULT_COLUMNS.freezeSessions]?: number;
}
