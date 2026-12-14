/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { esql, type ComposerQuery } from '@elastic/esql';
import { mobileDocuments } from '../../../common/mobile/documents';
import { mobileColumn, nonEmpty, resultColumn } from '../../../common/mobile/fields';
import {
  HTTP_CANCELLED_ERROR_TYPES,
  classifyMobileHttpRequests,
} from '../../../common/mobile/network';
import { OTEL_TRACES_INDEX } from '../../../common/otel_data';
import { MOBILE_REQUESTS_WINDOW_MINUTES } from '../../../common/sessions';
import { ESQL_MAX_ROWS, PAGE_KEY_COLUMN, type SummaryQuery } from './summary_queries';

/** The duration column of the rollup query's rows that pages go on from, -1 for none. */
export const CURSOR_MS_COLUMN = 'cursor_ms';

/** Joins a sample request's start and trace id; neither an ISO timestamp nor a trace id has one. */
export const ROLLUP_SAMPLE_SEPARATOR = ' ';

/** The columns of a rollup query row that name its rollup document. */
export const ROLLUP_KEY_COLUMNS = [
  'window_start',
  'service',
  'environment',
  'environment_name',
  'os_name',
  'release',
  'method',
  'host',
  'endpoint',
  'connection_type',
  'carrier',
] as const;

/** A time range of whole windows, `[from, to)`, as ISO 8601 strings. */
export interface RollupRange {
  from: string;
  to: string;
}

/** Where the next page of the rollup query starts: after this page key and duration. */
export interface RollupCursor {
  key: string;
  ms: number;
}

/**
 * A key column in a page key: `-` for null, else its length, a colon and its text, so no two keys'
 * columns ever make the same page key, whatever their text holds.
 */
const pageKeyPart = (column: string) => {
  const text = esql.exp`TO_STRING(${esql.col(column)})`;
  return esql.exp`CASE(${esql.col(column)} IS NULL, "-", CONCAT(TO_STRING(LENGTH(${text})), ":", ${text}))`;
};

/**
 * One row per rollup key, window and whole millisecond of duration of the mobile HTTP requests
 * that started in `range`: the rows of a key and window make one rollup document, and their
 * milliseconds its duration histogram. Requests are classified as the Network tab classifies them,
 * cancelled ones left out, and each span counts once by its trace and span ids, spans without a
 * span id left out: an SDK's retried export repeats a span, which only `raw_spans` counts. A
 * request without a duration has a null `ms`. Rows are sorted on their page key and
 * `CURSOR_MS_COLUMN`, so a range with more rows than a response holds is read in pages, each from
 * `after` the last row of the one before.
 */
export const mobileRequestRollupQuery = (
  { from, to }: RollupRange,
  maxRows: number = ESQL_MAX_ROWS,
  after?: RollupCursor,
  cancelledErrorTypes: readonly string[] = HTTP_CANCELLED_ERROR_TYPES
): SummaryQuery => {
  const timestamp = esql.col('@timestamp');
  const durationMs = resultColumn('durationMs');
  const traced = esql.exp`trace_id IS NOT NULL`;
  const tracedFailure = esql.exp`trace_id IS NOT NULL AND is_failure`;
  const documents = mobileDocuments({ indices: [OTEL_TRACES_INDEX] })
    .pipe`WHERE ${timestamp} >= ${{ rollup_from: from }} AND ${timestamp} < ${{ rollup_to: to }}
      AND ${mobileColumn('spanId')} IS NOT NULL`;

  const pageKey = esql.col(PAGE_KEY_COLUMN);
  const rows: ComposerQuery = classifyMobileHttpRequests(documents, cancelledErrorTypes).pipe`STATS
      started_at = MIN(${timestamp}),
      ${durationMs} = MAX(${durationMs}),
      http_status = MAX(http_status),
      has_outcome = MAX(has_outcome),
      is_4xx = MAX(is_4xx),
      is_5xx = MAX(is_5xx),
      is_network_failure = MAX(is_network_failure),
      is_failure = MAX(is_failure),
      service = MAX(${mobileColumn('serviceName')}),
      environment = MAX(${nonEmpty(mobileColumn('environment'))}),
      environment_name = MAX(${nonEmpty(mobileColumn('environmentName'))}),
      os_name = MAX(${nonEmpty(mobileColumn('osName'))}),
      release = MAX(${nonEmpty(mobileColumn('serviceVersion'))}),
      method = MAX(${resultColumn('method')}),
      host = MAX(${resultColumn('host')}),
      endpoint = MAX(${resultColumn('endpoint')}),
      connection_type = MAX(${nonEmpty(mobileColumn('networkConnectionType'))}),
      carrier = MAX(${nonEmpty(mobileColumn('carrierName'))}),
      copies = COUNT(*)
      BY trace_id = ${mobileColumn('traceId')}, span_id = ${mobileColumn('spanId')}`.pipe`EVAL
      window_start = DATE_TRUNC(${MOBILE_REQUESTS_WINDOW_MINUTES} minutes, started_at),
      ms = TO_LONG(ROUND(${durationMs})),
      sample_request = CONCAT(TO_STRING(started_at), ${ROLLUP_SAMPLE_SEPARATOR}, trace_id)`
    .pipe`STATS
      count = COUNT(*),
      with_outcome = COUNT(*) WHERE has_outcome,
      successes = COUNT(*) WHERE http_status >= 200 AND http_status < 300,
      redirects = COUNT(*) WHERE http_status >= 300 AND http_status < 400,
      client_errors = COUNT(*) WHERE is_4xx,
      server_errors = COUNT(*) WHERE is_5xx,
      network_failures = COUNT(*) WHERE is_network_failure,
      sum_ms = SUM(${durationMs}),
      timed = COUNT(${durationMs}),
      slowest_ms = MAX(${durationMs}) WHERE ${traced},
      slowest_sample = TOP(${durationMs}, 1, "desc", sample_request) WHERE ${traced},
      slowest_failed_ms = MAX(${durationMs}) WHERE ${tracedFailure},
      slowest_failed_sample = TOP(${durationMs}, 1, "desc", sample_request) WHERE ${tracedFailure},
      raw_spans = SUM(copies)
      BY ${ROLLUP_KEY_COLUMNS.map((column) => esql.col(column))}, ms`.pipe`EVAL
      ${pageKey} = CONCAT(${ROLLUP_KEY_COLUMNS.map(pageKeyPart)}),
      ${esql.col(CURSOR_MS_COLUMN)} = COALESCE(ms, -1)`;
  const page =
    after === undefined
      ? rows
      : rows.pipe`WHERE ${pageKey} > ${{ rollup_after_key: after.key }} OR (${pageKey} == ${{
          rollup_after_key: after.key,
        }} AND ${esql.col(CURSOR_MS_COLUMN)} > ${{ rollup_after_ms: after.ms }})`;
  const query = page.pipe`SORT ${pageKey}, ${esql.col(CURSOR_MS_COLUMN)}`.pipe`LIMIT ${maxRows}`;

  const { query: text, params } = query.toRequest();
  return { query: text, params: params as estypes.EsqlNamedValue[] };
};

/**
 * The spans per window in `range` that the rollups read, retried copies included: a window whose
 * count changed since it was rolled up, or while it was read, is rolled up again. A range of at most
 * `maxRows` windows always comes back whole.
 */
export const mobileRequestWindowCountsQuery = (
  { from, to }: RollupRange,
  maxRows: number = ESQL_MAX_ROWS,
  cancelledErrorTypes: readonly string[] = HTTP_CANCELLED_ERROR_TYPES
): SummaryQuery => {
  const timestamp = esql.col('@timestamp');
  const documents = mobileDocuments({ indices: [OTEL_TRACES_INDEX] })
    .pipe`WHERE ${timestamp} >= ${{ rollup_from: from }} AND ${timestamp} < ${{ rollup_to: to }}
      AND ${mobileColumn('spanId')} IS NOT NULL`;
  const query = classifyMobileHttpRequests(documents, cancelledErrorTypes).pipe`STATS
      spans = COUNT(*)
      BY window_start = DATE_TRUNC(${MOBILE_REQUESTS_WINDOW_MINUTES} minutes, ${timestamp})`
    .pipe`LIMIT ${maxRows}`;
  const { query: text, params } = query.toRequest();
  return { query: text, params: params as estypes.EsqlNamedValue[] };
};
