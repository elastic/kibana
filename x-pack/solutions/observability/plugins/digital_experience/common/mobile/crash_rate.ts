/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression, ESQLSingleAstItem } from '@elastic/esql/types';
import { CRASH_EVENTS } from '../otel_data';
import type { HistogramInterval } from '../types/applications';
import { SENT_LATE } from './crash_time';
import type { RESULT_COLUMNS } from './fields';
import { inValues, mobileColumn, resultColumn } from './fields';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

/** Whether a document is an on-time crash reported by EDOT Android or EDOT iOS. */
export const isCrashEvent = (): ESQLAstExpression =>
  esql.exp`${inValues('eventName', CRASH_EVENTS)} AND NOT COALESCE(${esql.exp(SENT_LATE)}, false)`;

/** Distinct sessions with an on-time crash, as a `STATS` field. */
export const crashedSessionsStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedSessions')} = COUNT_DISTINCT(${mobileColumn('sessionId')})`,
    isCrashEvent(),
  ]);

/** Distinct installations with an on-time crash, as a `STATS` field. */
export const crashedUsersStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedUsers')} = COUNT_DISTINCT(${mobileColumn('installationId')})`,
    isCrashEvent(),
  ]);

/** Distinct sessions and crashed sessions, for a crash rate. */
export const crashRateStats = (): ESQLSingleAstItem[] => [
  esql.exp`${resultColumn('sessions')} = COUNT_DISTINCT(${mobileColumn('sessionId')})`,
  crashedSessionsStat(),
];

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
  sessions > 0 ? Math.min(Math.max(0, crashedSessions), sessions) / sessions : null;

/** Share without a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a denominator. */
export const crashFreeShareOf = (total: number, crashed: number): number | null => {
  const rate = crashRateOf(total, crashed);
  return rate === null ? null : 1 - rate;
};
