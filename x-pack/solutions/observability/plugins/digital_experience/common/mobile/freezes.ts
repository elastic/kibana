/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Builder, type ComposerQuery } from '@elastic/esql';
import type { ESQLBinaryExpression, ESQLColumn, ESQLFunction } from '@elastic/esql/types';
import type { HistogramInterval } from '../types/applications';
import { FREEZE_KINDS, mobileColumn, resultColumn } from './fields';
import type { FreezeKind, RESULT_COLUMNS } from './fields';
import { MAX_SERIES_ROWS, toEsqlDuration } from './series';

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

export interface FreezeSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.kind]: FreezeKind;
  [RESULT_COLUMNS.freezes]: number;
}
