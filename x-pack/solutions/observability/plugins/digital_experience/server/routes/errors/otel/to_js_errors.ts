/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JS_ERROR_HISTOGRAM_BUCKETS, type JsErrorGroup } from '../../../../common/types/errors';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import { toLastSeen } from '../../../lib/helpers/aggregations';
import { histogramColumn, type JsErrorGroupRow } from './errors_query';

/** `value`, or `null` when missing or empty. */
const nonEmptyOrNull = (value: string | null | undefined): string | null =>
  value === undefined || value === null || value === '' ? null : value;

/** The errors per bucket of a group; a bucket the row has no count for has none. */
const toHistogram = (row: JsErrorGroupRow): number[] =>
  Array.from(
    { length: JS_ERROR_HISTOGRAM_BUCKETS },
    (_, index) => row[histogramColumn(index)] ?? 0
  );

/** Whether the query left out less frequent groups: it reads one more than the tab lists. */
export const toHasMoreErrors = (rows: readonly JsErrorGroupRow[]): boolean =>
  rows.length > ERROR_GROUPS_ROWS;

/** Maps the error groups, most frequent first, as many as the tab lists. */
export const toJsErrors = (rows: readonly JsErrorGroupRow[]): JsErrorGroup[] =>
  rows.slice(0, ERROR_GROUPS_ROWS).map((row) => ({
    fingerprint: row.fingerprint,
    type: nonEmptyOrNull(row.type),
    stacktrace: nonEmptyOrNull(row.stacktrace),
    message: nonEmptyOrNull(row.message),
    count: row.events,
    lastSeen: toLastSeen(Date.parse(row.last_seen)),
    histogram: toHistogram(row),
  }));
