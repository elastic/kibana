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
} from '@elastic/esql/types';
import { MOBILE_PLATFORM } from '../application_source';
import type { HistogramInterval } from '../types/applications';
import { FREEZE_KINDS, mobileColumn, nonEmpty, resultColumn } from './fields';
import type { FreezeKind, RESULT_COLUMNS } from './fields';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

/** Google Play's bad behavior threshold: the share of daily users with a user-perceived ANR. */
export const ANR_RATE_THRESHOLD = 0.0047;

/** Ranges this long or longer get a daily ANR rate, as Google Play's; shorter ones a single rate. */
export const MIN_DAILY_ANR_RANGE_MS = 2 * 24 * 60 * 60 * 1000;

export const ANR_RATE_INTERVAL: HistogramInterval = { value: 1, unit: 'd' };

/**
 * The kind of a document, read as a string, as any other stream can map `elastic.error.kind` as
 * another type, and ES|QL rejects the whole query on a field mapped as two types unless converted.
 */
const errorKindOf = (): ESQLFunction =>
  Builder.expression.func.call('TO_STRING', [mobileColumn('errorKind')]);

/** Whether a document is a freeze: an ANR or a hang. Not a crash, which has its own event name. */
const isFreeze = (kind: ESQLColumn): ESQLBinaryExpression =>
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

const installationIdOf = (): ESQLAstExpression => nonEmpty(mobileColumn('installationId'));

/** The Android documents, each with the user of a user-perceived ANR, null for any other. */
const androidWithAnrUsers = (query: ComposerQuery): ComposerQuery =>
  query.pipe`WHERE ${resultColumn('platform')} == ${MOBILE_PLATFORM.android}`.pipe`EVAL ${resultColumn(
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
