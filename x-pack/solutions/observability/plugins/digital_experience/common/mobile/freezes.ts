/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql } from '@elastic/esql';
import type {
  ESQLAstExpression,
  ESQLBinaryExpression,
  ESQLFunction,
} from '@elastic/esql/types';
import { MOBILE_PLATFORM } from '../application_source';
import { startOfDayIn } from '../time_zone';
import type { HistogramInterval } from '../types/applications';
import {
  FREEZE_KINDS,
  RESULT_COLUMNS,
  mobileColumn,
} from './fields';
import type { FreezeKind } from './fields';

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

/** The column that holds the hangs of `bin` in a row of the hang durations query. */
export const hangBinColumn = (bin: HangDurationBin): `hangs_${HangDurationBin}` => `hangs_${bin}`;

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

export interface FreezeSessionsRow {
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.androidSessions]?: number;
  [RESULT_COLUMNS.iosSessions]?: number;
  [RESULT_COLUMNS.anrSessions]?: number;
  [RESULT_COLUMNS.hangSessions]?: number;
}

/**
 * The sessions of the platforms whose SDK reported a freeze of its kind (ANRs on Android, hangs
 * on iOS), and those of them with one, from a row of `mobileSummaryFreezeStats` of the same `reports`.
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

export interface FreezeSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  /** Optional: ES|QL drops a column that is null in every row. */
  [RESULT_COLUMNS.anrs]?: number | null;
  [RESULT_COLUMNS.hangs]?: number | null;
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

/** The one row of the hang durations: the hangs per bin, and the thresholds they were reported with. */
export type HangDurationsRow = {
  [bin in HangDurationBin as `hangs_${bin}`]?: number | null;
} & {
  /** One threshold, or several; null for hangs from an SDK that doesn't report one. */
  [RESULT_COLUMNS.thresholds]?: number | number[] | null;
};
