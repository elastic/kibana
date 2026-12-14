/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { SPAN_KIND_CLIENT, SPAN_STATUS_ERROR } from '../otel_data';
import { type MobileConnection, type MobileEndpoint, type SampleRequest } from '../types/network';
import { mobileDocuments } from './documents';
import { RESULT_COLUMNS, inValues, mobileColumn, nonEmpty, resultColumn } from './fields';
import { mobilePanelQuery, withEnvironment, type MobilePanelFilters } from './filters';

/**
 * A path segment that is an identifier, not a name: all digits, a UUID, 16 or more hex characters,
 * or a token of 24 or more letters and digits with at least one of each. It has no backslashes
 * and no flags so it means the same in Java, where ES|QL `REPLACE` runs it, and in JavaScript.
 */
export const ENDPOINT_ID_SEGMENT_PATTERN =
  '/(?:[0-9]+' +
  '|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}' +
  '|[0-9a-fA-F]{16,}' +
  '|(?=[a-zA-Z0-9]*[a-zA-Z])(?=[a-zA-Z0-9]*[0-9])[a-zA-Z0-9]{24,})(?=/|$)';

const ENDPOINT_ID_PLACEHOLDER = '/{id}';
const SCHEME_AND_AUTHORITY_PATTERN = '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/]*';
const QUERY_AND_FRAGMENT_PATTERN = '[?#].*$';
/** The host of a URL without its user info and port, a bracketed IPv6 address included. */
const HOST_PATTERN = '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#@]*@)?(\\[[^\\]/?#]*\\]|[^/?#:]+).*$';

/** A path without its query and fragment, and with each identifier segment as `/{id}`. */
export const normalizeEndpointPath = (path: string): string =>
  path
    .replace(new RegExp(QUERY_AND_FRAGMENT_PATTERN), '')
    .replace(new RegExp(ENDPOINT_ID_SEGMENT_PATTERN, 'g'), ENDPOINT_ID_PLACEHOLDER);

/**
 * The path of a `url.full`, as `mobileHttpRequests` reads it when the SDK sends no `url.path`: the
 * query and fragment go first, so a `/` in them is never taken for the path.
 */
export const pathOfUrl = (url: string): string => {
  const withoutQuery = url.replace(new RegExp(QUERY_AND_FRAGMENT_PATTERN), '');
  return withoutQuery.includes('://')
    ? withoutQuery.replace(new RegExp(SCHEME_AND_AUTHORITY_PATTERN), '')
    : withoutQuery;
};

/** The host of a `url.full`, as `mobileHttpRequests` reads it when the SDK sends no `server.address`. */
export const hostOfUrl = (url: string): string | null =>
  url.includes('://') ? url.replace(new RegExp(HOST_PATTERN), '$1') : null;

/**
 * The `error.type` values the SDKs set on a cancelled request, once agreed (rum-dev#70). Requests
 * with one of them are left out of the Network tab and the session summaries behind the
 * Overview's request KPIs; while it is empty a cancellation counts as the network failure it looks
 * like.
 */
export const HTTP_CANCELLED_ERROR_TYPES: readonly string[] = [];

/** Where the mobile HTTP requests are read, and which of them count. */
export interface MobileRequestOptions {
  environment?: string;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  /** The cancellation markers, `HTTP_CANCELLED_ERROR_TYPES` unless set. */
  cancelledErrorTypes?: readonly string[];
}

/**
 * Every HTTP request of a mobile app, as the browser's requests table counts them: a client span
 * with a method. The `has_outcome` column marks the ones with a status code or an error span
 * status, which the failure rate divides by. Requests are classified by status code, never by
 * `error.type`. Paths are normalized here, before any `STATS`, because percentiles can't be merged
 * across the endpoints that normalizing joins. `endpoint` is null when the span records no URL.
 */
export const mobileHttpRequests = (
  filters: MobilePanelFilters,
  { environment, indices, cancelledErrorTypes = HTTP_CANCELLED_ERROR_TYPES }: MobileRequestOptions
): ComposerQuery =>
  classifyMobileHttpRequests(
    withEnvironment(mobilePanelQuery(filters, mobileDocuments({ indices })), environment),
    cancelledErrorTypes
  );

/**
 * The HTTP requests among mobile `documents`, classified as `mobileHttpRequests` describes, so the
 * Network tab's queries and the requests rollup task count them alike. A negative duration, from a
 * clock that went back, counts as no duration.
 */
export const classifyMobileHttpRequests = (
  documents: ComposerQuery,
  cancelledErrorTypes: readonly string[] = HTTP_CANCELLED_ERROR_TYPES
): ComposerQuery => {
  let query = documents.pipe`WHERE COALESCE(${mobileColumn('spanKind')} == ${SPAN_KIND_CLIENT}, false)
      AND TO_STRING(${mobileColumn('httpMethod')}) IS NOT NULL`;

  if (cancelledErrorTypes.length > 0) {
    query = query.pipe`WHERE NOT COALESCE(${inValues('errorType', cancelledErrorTypes)}, false)`;
  }

  const urlFull = mobileColumn('urlFull');
  const spanIsError = esql.exp`COALESCE(${mobileColumn('spanStatus')} == ${SPAN_STATUS_ERROR}, false)`;

  return query.pipe`EVAL
      http_status = TO_LONG(${mobileColumn('httpStatusCode')}),
      url_without_query = REPLACE(${urlFull}, ${QUERY_AND_FRAGMENT_PATTERN}, "")`.pipe`EVAL
      raw_path = COALESCE(
        ${nonEmpty(mobileColumn('urlPath'))},
        CASE(
          CONTAINS(url_without_query, "://"),
          REPLACE(url_without_query, ${SCHEME_AND_AUTHORITY_PATTERN}, ""),
          url_without_query
        )
      )`.pipe`EVAL
      ${resultColumn('method')} = TO_STRING(${mobileColumn('httpMethod')}),
      ${resultColumn('host')} = COALESCE(
        ${nonEmpty(mobileColumn('serverAddress'))},
        CASE(CONTAINS(${urlFull}, "://"), REPLACE(${urlFull}, ${HOST_PATTERN}, "$1"), NULL)
      ),
      endpoint_path = REPLACE(
        REPLACE(raw_path, ${QUERY_AND_FRAGMENT_PATTERN}, ""),
        ${ENDPOINT_ID_SEGMENT_PATTERN},
        ${ENDPOINT_ID_PLACEHOLDER}
      )`.pipe`EVAL
      ${resultColumn('endpoint')} = COALESCE(
        ${nonEmpty(mobileColumn('urlTemplate'))},
        CASE(endpoint_path == "", "/", endpoint_path)
      ),
      has_outcome = http_status IS NOT NULL OR ${spanIsError},
      is_4xx = COALESCE(http_status >= 400 AND http_status < 500, false),
      is_5xx = COALESCE(http_status >= 500 AND http_status < 600, false),
      is_network_failure = COALESCE(http_status IS NULL OR http_status == 0, true) AND ${spanIsError}`
    .pipe`EVAL
      is_failure = is_4xx OR is_5xx OR is_network_failure,
      ${resultColumn('durationMs')} = CASE(
        ${mobileColumn('spanDuration')} >= 0,
        ${mobileColumn('spanDuration')} / 1000000.0,
        NULL
      )`;
};

/**
 * One row of the endpoints query (`mobileRollupEndpointsQuery`). The computed columns are optional: ES|QL drops a column that is
 * null in every row.
 */
export interface MobileEndpointRow {
  [RESULT_COLUMNS.method]: string;
  [RESULT_COLUMNS.host]?: string | null;
  [RESULT_COLUMNS.endpoint]?: string | null;
  [RESULT_COLUMNS.count]: number;
  [RESULT_COLUMNS.withOutcome]?: number | null;
  [RESULT_COLUMNS.p95]?: number | null;
  [RESULT_COLUMNS.average]?: number | null;
  [RESULT_COLUMNS.timeSpent]?: number | null;
  [RESULT_COLUMNS.clientErrors]?: number | null;
  [RESULT_COLUMNS.serverErrors]?: number | null;
  [RESULT_COLUMNS.networkFailures]?: number | null;
  [RESULT_COLUMNS.slowestSample]?: string | null;
  [RESULT_COLUMNS.slowestDurationMs]?: number | null;
  [RESULT_COLUMNS.slowestFailedSample]?: string | null;
  [RESULT_COLUMNS.slowestFailedDurationMs]?: number | null;
}

/**
 * Joins a sample request's start, trace id and cluster; neither an ISO timestamp, a trace id nor a
 * cluster alias has one.
 */
const SAMPLE_SEPARATOR = ' ';

/**
 * The request of a `TOP` sample payload: its start, its trace id, then the remote cluster its
 * rollup is from, which is empty or absent for this cluster's.
 */
const toSampleRequest = (
  sample: string | null | undefined,
  durationMs: number | null | undefined
): SampleRequest | null => {
  if (!sample || durationMs == null) {
    return null;
  }
  const [start, traceId, cluster] = sample.split(SAMPLE_SEPARATOR);
  const startTime = new Date(start);
  if (!traceId || Number.isNaN(startTime.getTime())) {
    return null;
  }
  return {
    traceId,
    startTime: startTime.toISOString(),
    durationMs,
    backendSpanCount: null,
    openableInApm: null,
    traceIndices: null,
    ...(cluster ? { cluster } : {}),
  };
};

/** The endpoint of a row; its failure rate is `null` when no request has a known outcome. */
export const toMobileEndpoint = (row: MobileEndpointRow): MobileEndpoint => {
  const withOutcome = row[RESULT_COLUMNS.withOutcome] ?? 0;
  const clientErrors = row[RESULT_COLUMNS.clientErrors] ?? 0;
  const serverErrors = row[RESULT_COLUMNS.serverErrors] ?? 0;
  const networkFailures = row[RESULT_COLUMNS.networkFailures] ?? 0;
  return {
    method: row[RESULT_COLUMNS.method],
    host: row[RESULT_COLUMNS.host] ?? null,
    endpoint: row[RESULT_COLUMNS.endpoint] ?? null,
    count: row[RESULT_COLUMNS.count],
    withOutcome,
    p95Ms: row[RESULT_COLUMNS.p95] ?? null,
    avgMs: row[RESULT_COLUMNS.average] ?? null,
    timeSpentMs: row[RESULT_COLUMNS.timeSpent] ?? 0,
    clientErrors,
    serverErrors,
    networkFailures,
    failureRate:
      withOutcome > 0 ? (clientErrors + serverErrors + networkFailures) / withOutcome : null,
    slowestRequest: toSampleRequest(
      row[RESULT_COLUMNS.slowestSample],
      row[RESULT_COLUMNS.slowestDurationMs]
    ),
    slowestFailedRequest: toSampleRequest(
      row[RESULT_COLUMNS.slowestFailedSample],
      row[RESULT_COLUMNS.slowestFailedDurationMs]
    ),
  };
};

/** One row of the connections query (`mobileRollupConnectionsQuery`); ES|QL drops a column that is null in every row. */
export interface MobileConnectionRow {
  [RESULT_COLUMNS.connectionType]?: string | null;
  [RESULT_COLUMNS.carrier]?: string | null;
  [RESULT_COLUMNS.count]: number;
  [RESULT_COLUMNS.p95]?: number | null;
  [RESULT_COLUMNS.failureRate]?: number | null;
}

/** The connection of a row. */
export const toMobileConnection = (row: MobileConnectionRow): MobileConnection => ({
  connectionType: row[RESULT_COLUMNS.connectionType] ?? null,
  carrier: row[RESULT_COLUMNS.carrier] ?? null,
  count: row[RESULT_COLUMNS.count],
  p95Ms: row[RESULT_COLUMNS.p95] ?? null,
  failureRate: row[RESULT_COLUMNS.failureRate] ?? null,
});
