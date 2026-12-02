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
import { isJavascriptCrash, reportRelease } from './crash_fingerprint';
import { CRASH_TIME, SENT_LATE } from './crash_time';
import type { RESULT_COLUMNS } from './fields';
import {
  inValues,
  mobileColumn,
  nonEmpty,
  normalizedSessionId,
  resultColumn,
  sessionsStat,
} from './fields';
import { mobilePanelQuery, type MobilePanelFilters } from './filters';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

export interface CrashEventsRange {
  start: number;
  end: number;
  /** Applied after attributing EDOT iOS crash reports to the release in the report. */
  release?: string;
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

/**
 * Documents of `[start, end)` when run with a `mobileTimeFilter(start, end, ...)` window: non-crash
 * events keep `@timestamp` and `service.version`, while on-time crashes are dated at `CRASH_TIME`
 * and attributed to the release in an EDOT iOS report.
 */
export const withCrashEventsInRange = (
  query: ComposerQuery,
  { start, end, release }: CrashEventsRange
): ComposerQuery => {
  const serviceVersion = mobileColumn('serviceVersion');
  const crashRelease = resultColumn('crashRelease');
  const rangeEnd = { range_end: new Date(end).toISOString() };
  const crashStart = { crash_start: new Date(start).toISOString() };
  const crashEnd = { crash_end: new Date(end).toISOString() };
  const isNotCrash = esql.exp`NOT COALESCE(${inValues('eventName', CRASH_EVENTS)}, false)`;
  const attributedRelease = esql.exp`COALESCE(${nonEmpty(crashRelease)}, TO_STRING(${serviceVersion}))`;

  if (release) {
    return query.pipe`FORK
      (WHERE @timestamp < TO_DATETIME(${rangeEnd}) AND ${isNotCrash} AND ${serviceVersion} == ${{ release }}
        | EVAL @timestamp = TO_DATETIME(@timestamp), ${serviceVersion} = TO_STRING(${serviceVersion}))
      (WHERE ${isCrashEvent()}
        | EVAL @timestamp = ${esql.exp(CRASH_TIME)}
        | WHERE @timestamp >= TO_DATETIME(${crashStart}) AND @timestamp < TO_DATETIME(${crashEnd})
        | EVAL ${crashRelease} = ${reportRelease()}
        | EVAL ${serviceVersion} = ${attributedRelease}
        | DROP ${crashRelease}
        | WHERE ${serviceVersion} == ${{ crash_release: release }})`;
  }

  return query.pipe`FORK
    (WHERE @timestamp < TO_DATETIME(${rangeEnd}) AND ${isNotCrash}
      | EVAL @timestamp = TO_DATETIME(@timestamp), ${serviceVersion} = TO_STRING(${serviceVersion}))
    (WHERE ${isCrashEvent()}
      | EVAL @timestamp = ${esql.exp(CRASH_TIME)}
      | WHERE @timestamp >= TO_DATETIME(${crashStart}) AND @timestamp < TO_DATETIME(${crashEnd})
      | EVAL ${crashRelease} = ${reportRelease()}
      | EVAL ${serviceVersion} = ${attributedRelease}
      | DROP ${crashRelease})`;
};

/** Panel documents in `[start, end)`, attributing delayed EDOT iOS crashes to when and where they crashed. */
export const mobilePanelRangeQuery = (
  { release, ...filters }: MobilePanelFilters,
  start: number,
  end: number
): ComposerQuery => withCrashEventsInRange(mobilePanelQuery(filters), { start, end, release });

/** Distinct sessions (`session.id`, case-insensitive) with an on-time native crash, as a `STATS` field. */
export const crashedSessionsStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedSessions')} = COUNT_DISTINCT(${normalizedSessionId()})`,
    isNativeCrashEvent(),
  ]);

/** Distinct installations with an on-time native crash, as a `STATS` field. */
export const crashedUsersStat = (): ESQLSingleAstItem =>
  Builder.expression.where([
    esql.exp`${resultColumn('crashedUsers')} = COUNT_DISTINCT(${mobileColumn('installationId')})`,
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
  sessions > 0 ? Math.min(Math.max(0, crashedSessions), sessions) / sessions : null;

/** Share without a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a denominator. */
export const crashFreeShareOf = (total: number, crashed: number): number | null => {
  const rate = crashRateOf(total, crashed);
  return rate === null ? null : 1 - rate;
};
