/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  JS_ERROR_HISTOGRAM_BUCKETS,
  type JsErrorGroup,
  type JsErrorMetrics,
  type JsErrorSummary,
} from '../../../../common/types/errors';
import { ERROR_GROUPS_ROWS } from '../../../../common/top_rows';
import { toLastSeen } from '../../../lib/helpers/aggregations';
import {
  histogramColumn,
  type HistogramRow,
  type JsErrorGroupRow,
  type JsErrorSummaryRow,
} from './errors_query';

/** `value`, or `null` when missing or empty. */
const nonEmptyOrNull = (value: string | null | undefined): string | null =>
  value === undefined || value === null || value === '' ? null : value;

/** The errors per bucket of a group; a bucket the row has no count for has none. */
const toHistogram = (row?: HistogramRow): number[] =>
  Array.from({ length: JS_ERROR_HISTOGRAM_BUCKETS }, (_, index) =>
    Math.round(row?.[histogramColumn(index)] ?? 0)
  );

const observedVersions = (rows: readonly JsErrorSummaryRow[]) => {
  const versions = rows
    .flatMap(({ app_version: version, first_seen: firstSeen, is_current: current }) =>
      version && firstSeen ? [{ version, firstSeen: Date.parse(firstSeen), current }] : []
    )
    .sort((a, b) => a.firstSeen - b.firstSeen || a.version.localeCompare(b.version));

  // With no version history, the first observation is a baseline, not a change.
  return versions
    .filter(({ current, firstSeen }) => current && firstSeen > versions[0].firstSeen)
    .map(({ version, firstSeen }) => ({ version, firstSeen: new Date(firstSeen).toISOString() }));
};

export const toJsErrorSummary = (rows: readonly JsErrorSummaryRow[]): JsErrorSummary => {
  const totals = (current: boolean) =>
    rows.find((row) => row.is_current === current && row.total != null);
  const viewSource = rows.some((row) => row.nav_views) ? 'nav_views' : 'load_views';
  const metrics = (current: boolean): JsErrorMetrics => {
    const row = totals(current);
    return {
      total: Math.round(row?.total ?? 0),
      groups: rows.find((item) => item.is_current === current && item.groups != null)?.groups ?? 0,
      sessions: Math.round(row?.sessions ?? 0),
      ...(row?.total_sessions != null && { totalSessions: Math.round(row.total_sessions) }),
      pageViews: Math.round(row?.[viewSource] ?? 0),
    };
  };
  const releases = observedVersions(rows);
  return {
    current: metrics(true),
    previous: metrics(false),
    histogram: toHistogram(totals(true)),
    ...(releases.length > 0 && { releases }),
  };
};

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
    count: Math.round(row.events),
    ...(row.first_seen && { firstSeen: new Date(row.first_seen).toISOString() }),
    ...(row.previous_count !== undefined && {
      sessions: row.sessions === undefined ? undefined : Math.round(row.sessions),
      previousCount: Math.round(row.previous_count),
    }),
    lastSeen: toLastSeen(Date.parse(row.last_seen)),
    histogram: toHistogram(row),
  }));
