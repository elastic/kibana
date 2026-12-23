/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { NETWORK_TREND_COLUMNS, TIME_BUCKET_CALL } from '../network_trend_esql';
import { OTEL_SPAN_ID, SPAN_KIND_CLIENT, SPAN_STATUS_ERROR } from '../otel_data';
import {
  MOBILE_CONNECTION_ROWS,
  MOBILE_ENDPOINT_ROWS,
  type MobileConnection,
  type MobileEndpoint,
  type SampleRequest,
} from '../types/network';
import { mobileDocuments } from './documents';
import {
  RESULT_COLUMNS,
  inValues,
  mobileColumn,
  nonEmpty,
  nonEmptyOr,
  resultColumn,
} from './fields';
import {
  MOBILE_FILTER_VALUES,
  mobilePanelQuery,
  withEnvironment,
  type MobilePanelFilters,
} from './filters';
import type { MobileFilterName } from './mobile_filters';

/**
 * A path segment that is an identifier, not a name: all digits, a UUID, 16 or more hex characters,
 * or a token of 24 or more letters and digits with at least one of each, as ES|QL `REPLACE` runs
 * it in Java.
 */
export const ENDPOINT_ID_SEGMENT_PATTERN =
  '/(?:[0-9]+' +
  '|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}' +
  '|[0-9a-fA-F]{16,}' +
  '|(?=[a-zA-Z0-9]*[a-zA-Z])(?=[a-zA-Z0-9]*[0-9])[a-zA-Z0-9]{24,})(?=/|$)';

const ENDPOINT_ID_PLACEHOLDER = '/{id}';

/**
 * The `error.type` values the SDKs set on a cancelled request, once agreed (rum-dev#70). Requests
 * with one of them are left out of the Network tab and the session summaries behind the
 * Overview's request KPIs; while it is empty a cancellation counts as the network failure it looks
 * like.
 */
export const HTTP_CANCELLED_ERROR_TYPES: readonly string[] = [];

/**
 * Whether an HTTP request failed, as the Network tab classifies it: a 4xx or 5xx status, or no
 * status with an error span status, the status 0 counting as none as no response came back. The
 * session summaries and the session timeline read it this way too, so a request is red in one only
 * if it is counted failed in the other. `status` is the status code as a number, and `hasNoResponse`
 * says the span ended in error; a null counts as false, as in a filter.
 */
export const httpRequestFailedCondition = ({
  status,
  hasNoResponse,
}: {
  status: string;
  hasNoResponse: string;
}): string =>
  `((${status} >= 400 AND ${status} < 600) OR (${hasNoResponse} AND (${status} IS NULL OR ${status} == 0)))`;

/** Where the mobile HTTP requests are read, and which of them count. */
export interface MobileRequestOptions {
  environment?: string;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  /** The cancellation markers, `HTTP_CANCELLED_ERROR_TYPES` unless set. */
  cancelledErrorTypes?: readonly string[];
  /** Metadata fields read with the spans, e.g. `_index`, which names the cluster of a span. */
  metadataFields?: readonly string[];
  /** A KQL query on the spans' fields, e.g. the Network tab's in its Discover link. */
  kuery?: string;
}

/** The `network.connection.type` of a cellular connection, as OpenTelemetry names it. */
const CELLULAR_CONNECTION_TYPE = 'cell';

/**
 * Every HTTP request of a mobile app, as the browser's requests table counts them: a client span
 * with a method. The `has_outcome` column marks the ones with a status code or an error span
 * status, which the failure rate divides by; the status 0 counts as none, as in the session
 * summaries, as no response came back. Requests are classified by status code, never by
 * `error.type`. Paths are normalized here, before any `STATS`, because percentiles can't be merged
 * across the endpoints that normalizing joins. `endpoint` is null when the span records no URL.
 */
export const mobileHttpRequests = (
  filters: MobilePanelFilters,
  {
    environment,
    indices,
    cancelledErrorTypes = HTTP_CANCELLED_ERROR_TYPES,
    metadataFields,
    kuery,
  }: MobileRequestOptions
): ComposerQuery =>
  classifyMobileHttpRequests(
    mobileHttpRequestSpans(filters, {
      environment,
      indices,
      cancelledErrorTypes,
      metadataFields,
      kuery,
    })
  );

/**
 * The spans `mobileHttpRequests` counts as HTTP requests, unclassified: for a read that needs only
 * the span's own fields, e.g. the filter options, as classifying parses every request's URL.
 */
export const mobileHttpRequestSpans = (
  filters: MobilePanelFilters,
  {
    environment,
    indices,
    cancelledErrorTypes = HTTP_CANCELLED_ERROR_TYPES,
    metadataFields,
    kuery,
  }: MobileRequestOptions
): ComposerQuery => {
  const query = withEnvironment(
    mobilePanelQuery(filters, mobileDocuments({ indices, metadataFields, kuery })),
    environment
  ).pipe`WHERE COALESCE(${mobileColumn('spanKind')} == ${SPAN_KIND_CLIENT}, false)
      AND TO_STRING(${mobileColumn('httpMethod')}) IS NOT NULL`;

  return cancelledErrorTypes.length > 0
    ? query.pipe`WHERE NOT COALESCE(${inValues('errorType', cancelledErrorTypes)}, false)`
    : query;
};

/**
 * The HTTP request spans `query` reads, classified as `mobileHttpRequests` describes.
 */
const classifyMobileHttpRequests = (query: ComposerQuery): ComposerQuery =>
  classifyRequestOutcomes(classifyRequestEndpoints(query));

/**
 * The method, host and endpoint of the HTTP request spans `query` reads. It parses every request's
 * URL, the costliest step of a read, so only the reads by endpoint take it.
 */
const classifyRequestEndpoints = (query: ComposerQuery): ComposerQuery => {
  // The SDK's own host and path first, else those `URI_PARTS` reads from `url.full`: an empty path
  // for a root URL, and none for a missing or unparseable one, whose endpoint stays null instead of
  // joining the host's `/`.
  const host = nonEmptyOr(mobileColumn('serverAddress'), esql.exp`url_parts.domain`);
  const path = nonEmptyOr(mobileColumn('urlPath'), esql.exp`url_parts.path`);

  // `URI_PARTS` is in technical preview since 9.4; this plugin ships from 9.7.
  return query.pipe`URI_PARTS url_parts = ${mobileColumn('urlFull')}`.pipe`EVAL
      ${resultColumn('method')} = TO_STRING(${mobileColumn('httpMethod')}),
      ${resultColumn('host')} = ${host},
      endpoint_path = REPLACE(
        ${path},
        ${ENDPOINT_ID_SEGMENT_PATTERN},
        ${ENDPOINT_ID_PLACEHOLDER}
      )`.pipe`DROP url_parts.*`.pipe`EVAL
      ${resultColumn('endpoint')} = COALESCE(
        ${nonEmpty(mobileColumn('urlTemplate'))},
        CASE(endpoint_path == "", "/", endpoint_path)
      )`;
};

/**
 * The status, outcome and duration of the HTTP request spans `query` reads. A negative duration,
 * from a clock that went back, counts as no duration.
 */
const classifyRequestOutcomes = (query: ComposerQuery): ComposerQuery => {
  const spanIsError = esql.exp`COALESCE(${mobileColumn('spanStatus')} == ${SPAN_STATUS_ERROR}, false)`;

  return query.pipe`EVAL
      http_status = CASE(TO_LONG(${mobileColumn('httpStatusCode')}) != 0, TO_LONG(${mobileColumn('httpStatusCode')})),
      has_outcome = http_status IS NOT NULL OR ${spanIsError},
      is_4xx = COALESCE(http_status >= 400 AND http_status < 500, false),
      is_5xx = COALESCE(http_status >= 500 AND http_status < 600, false),
      is_network_failure = http_status IS NULL AND ${spanIsError}`.pipe`EVAL
      is_failure = is_4xx OR is_5xx OR is_network_failure,
      ${resultColumn('durationMs')} = CASE(
        ${mobileColumn('spanDuration')} >= 0,
        ${mobileColumn('spanDuration')} / 1000000.0,
        NULL
      )`;
};

/**
 * One row of `mobileEndpointsQuery`. The computed columns are optional: ES|QL drops a column that is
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
 * The start, trace id and remote cluster of a `TOP` sample payload, `null` when it is malformed.
 * The cluster is empty or absent for this cluster's requests.
 */
const parseSamplePayload = (
  payload: string
): { startTime: string; traceId: string; cluster?: string } | null => {
  const [start, traceId, cluster] = payload.split(SAMPLE_SEPARATOR);
  const startTime = new Date(start);
  if (!traceId || Number.isNaN(startTime.getTime())) {
    return null;
  }
  return { startTime: startTime.toISOString(), traceId, ...(cluster ? { cluster } : {}) };
};

/** The cluster of a span: the alias before `:` in its `_index`, empty for this cluster's. */
const spanCluster = () =>
  esql.exp`CASE(LOCATE(_index, ":") > 0, SUBSTRING(_index, 1, LOCATE(_index, ":") - 1), "")`;

/** Leaves out the spans at the end of Lens's range, before they are grouped per request. */
const RANGE_END_EXCLUSIVE = 'WHERE @timestamp < TO_DATETIME(?_tend)';

/**
 * The app's HTTP requests, each once by its trace and span ids, as an SDK can export a span twice:
 * its start as `@timestamp`, its outcome and its connection, and with `byEndpoint` its method, host,
 * endpoint and the cluster it was read from. Spans without a span id are left out, as they can't be
 * told apart. The carrier is kept on cellular only, as an SDK can report the SIM's carrier on wifi
 * too. A Lens chart's source sets `beforeRangeEnd`, as Lens's time filter includes the range's end,
 * where the tables' doesn't.
 */
const requestsPerSpan = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions,
  {
    beforeRangeEnd = false,
    byEndpoint = false,
  }: { beforeRangeEnd?: boolean; byEndpoint?: boolean } = {}
): ComposerQuery => {
  const spans = mobileHttpRequestSpans(
    filters,
    byEndpoint ? { ...options, metadataFields: ['_index'] } : options
  );
  const inRange = beforeRangeEnd ? spans.pipe(RANGE_END_EXCLUSIVE) : spans;
  const requests = classifyRequestOutcomes(byEndpoint ? classifyRequestEndpoints(inRange) : inRange)
    .pipe`WHERE ${mobileColumn('spanId')} IS NOT NULL`;
  const aggregates = [
    esql.exp`${esql.col('@timestamp')} = MIN(${esql.col('@timestamp')})`,
    esql.exp`${resultColumn('durationMs')} = MAX(${resultColumn('durationMs')})`,
    esql.exp`http_status = MAX(http_status)`,
    esql.exp`${resultColumn('connectionType')} = MAX(${nonEmpty(mobileColumn('networkConnectionType'))})`,
    esql.exp`${resultColumn('carrier')} = MAX(
      CASE(${mobileColumn('networkConnectionType')} == ${CELLULAR_CONNECTION_TYPE}, ${nonEmpty(mobileColumn('carrierName'))})
    )`,
    esql.exp`has_outcome = MAX(has_outcome)`,
    esql.exp`is_4xx = MAX(is_4xx)`,
    esql.exp`is_5xx = MAX(is_5xx)`,
    esql.exp`is_network_failure = MAX(is_network_failure)`,
    esql.exp`is_failure = MAX(is_failure)`,
    ...(byEndpoint
      ? [
          esql.exp`${resultColumn('method')} = MAX(${resultColumn('method')})`,
          esql.exp`${resultColumn('host')} = MAX(${resultColumn('host')})`,
          esql.exp`${resultColumn('endpoint')} = MAX(${resultColumn('endpoint')})`,
          esql.exp`request_cluster = MAX(${spanCluster()})`,
        ]
      : []),
  ];
  return requests.pipe`STATS ${aggregates}
      BY trace_id = ${mobileColumn('traceId')}, span_id = ${mobileColumn('spanId')}`;
};

/** The requests of a trend, per span, in the same half-open range as the tables. */
const trendRequestsPerSpan = (filters: MobilePanelFilters, options: MobileRequestOptions) =>
  requestsPerSpan(filters, options, { beforeRangeEnd: true });

/**
 * The endpoints of the app's HTTP requests, by count, up to `MOBILE_ENDPOINT_ROWS`; the time range
 * and the tab's KQL query are the request's filter. Each request counts once (`requestsPerSpan`). A sample
 * request's start, trace and cluster are one `TOP` payload, so a tie on duration can't pair one
 * request's trace with another's start.
 */
export const mobileEndpointsQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): ComposerQuery => {
  const count = resultColumn('count');
  const method = resultColumn('method');
  const host = resultColumn('host');
  const endpoint = resultColumn('endpoint');
  const durationMs = resultColumn('durationMs');
  const sample = esql.col('sample_request');
  const traced = esql.exp`trace_id IS NOT NULL`;
  const tracedFailure = esql.exp`trace_id IS NOT NULL AND is_failure`;

  return (
    requestsPerSpan(filters, options, { byEndpoint: true }).pipe`EVAL ${sample} = CONCAT(
      TO_STRING(${esql.col('@timestamp')}),
      ${SAMPLE_SEPARATOR},
      trace_id,
      ${SAMPLE_SEPARATOR},
      request_cluster
    )`.pipe`STATS
      ${count} = COUNT(*),
      ${resultColumn('withOutcome')} = COUNT(*) WHERE has_outcome,
      ${resultColumn('p95')} = PERCENTILE(${durationMs}, 95),
      ${resultColumn('average')} = AVG(${durationMs}),
      ${resultColumn('timeSpent')} = SUM(${durationMs}),
      ${resultColumn('clientErrors')} = COUNT(*) WHERE is_4xx,
      ${resultColumn('serverErrors')} = COUNT(*) WHERE is_5xx,
      ${resultColumn('networkFailures')} = COUNT(*) WHERE is_network_failure,
      ${resultColumn('slowestDurationMs')} = MAX(${durationMs}) WHERE ${traced},
      ${resultColumn('slowestSample')} = TOP(${durationMs}, 1, "desc", ${sample}) WHERE ${traced},
      ${resultColumn('slowestFailedDurationMs')} = MAX(${durationMs}) WHERE ${tracedFailure},
      ${resultColumn('slowestFailedSample')} = TOP(${durationMs}, 1, "desc", ${sample}) WHERE ${tracedFailure}
      BY ${method}, ${host}, ${endpoint}`
      // Ties by key, so the same endpoints make the cut at the row limit on every read.
      .pipe`SORT ${count} DESC, ${method}, ${host}, ${endpoint}`.pipe`LIMIT ${MOBILE_ENDPOINT_ROWS}`
  );
};

/**
 * The most trace and host pairs the coverage reads. An ES|QL query has no cursor to page with, and
 * returns 10,000 rows at most, whatever its `LIMIT`: one more than this is asked for, which stays
 * under that cap and tells whether there are more.
 */
export const MOBILE_HOST_TRACES_ROWS = 9_999;

/** One row of `mobileHostTracesQuery`: a trace, a host it called, and the time of its requests. */
export interface MobileHostTraceRow {
  trace_id: string;
  [RESULT_COLUMNS.host]: string;
  /** The remote cluster the spans were read from; empty for this cluster's. */
  request_cluster?: string | null;
  first_seen: string;
  last_seen: string;
}

/**
 * The app's HTTP requests by trace and host, with the time of each trace's requests there, to look
 * for the backend spans of the traces, in the order of the trace so that the same traces make the
 * cut at the row limit on every read. Each request counts once (`requestsPerSpan`), with the page's
 * filters, the environment and the tab's KQL query.
 */
export const mobileHostTracesQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): ComposerQuery => {
  const host = resultColumn('host');
  const timestamp = esql.col('@timestamp');
  return requestsPerSpan(filters, options, { byEndpoint: true })
    .pipe`WHERE trace_id IS NOT NULL AND ${host} IS NOT NULL`
    .pipe`STATS first_seen = MIN(${timestamp}), last_seen = MAX(${timestamp})
      BY trace_id, ${host}, request_cluster`.pipe`SORT trace_id, ${host}, request_cluster`
    .pipe`LIMIT ${MOBILE_HOST_TRACES_ROWS + 1}`;
};

/** The request of a `TOP` sample payload and its duration. */
const toSampleRequest = (
  sample: string | null | undefined,
  durationMs: number | null | undefined
): SampleRequest | null => {
  if (!sample || durationMs == null) {
    return null;
  }
  const parsed = parseSamplePayload(sample);
  return parsed
    ? { ...parsed, durationMs, backendSpanCount: null, openableInApm: null, traceIndices: null }
    : null;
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
    timeSpentMs: row[RESULT_COLUMNS.timeSpent] ?? null,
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

/** One row of `mobileConnectionsQuery`; ES|QL drops a column that is null in every row. */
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

/**
 * The app's HTTP requests by connection type and carrier, by count, up to `MOBILE_CONNECTION_ROWS`.
 * Both come from the request spans, which carry the network at the time of the request; each
 * request counts once (`requestsPerSpan`).
 */
export const mobileConnectionsQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): ComposerQuery => {
  const count = resultColumn('count');
  const withOutcome = resultColumn('withOutcome');
  const connectionType = resultColumn('connectionType');
  const carrier = resultColumn('carrier');
  return requestsPerSpan(filters, options).pipe`STATS
      ${count} = COUNT(*),
      ${withOutcome} = COUNT(*) WHERE has_outcome,
      failed = COUNT(*) WHERE is_failure,
      ${resultColumn('p95')} = PERCENTILE(${resultColumn('durationMs')}, 95)
      BY ${connectionType}, ${carrier}`.pipe`EVAL
      ${resultColumn('failureRate')} = CASE(${withOutcome} > 0, TO_DOUBLE(failed) / ${withOutcome})`
    .pipe`SORT ${count} DESC, ${connectionType}, ${carrier}`.pipe`LIMIT ${MOBILE_CONNECTION_ROWS}`;
};

const {
  time,
  p50,
  p95,
  average,
  failureRate,
  success,
  redirect,
  clientError,
  serverError,
  noResponse,
} = NETWORK_TREND_COLUMNS;

/**
 * Lens fills `?_tstart` and `?_tend`, so those stay in the text; the other values are written in.
 * Each request counts once (`requestsPerSpan`), bucketed by its start.
 */
const printTrend = (query: ComposerQuery): string =>
  query.pipe`SORT ${esql.col(time)}`.inlineParams().print('pipe-multiline');

const timeBucket = () => esql.exp(TIME_BUCKET_CALL);

/** The median, 95th percentile and average duration of the requests per bucket, in milliseconds. */
export const mobileRequestLatencyTrendQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): string => {
  const durationMs = resultColumn('durationMs');
  return printTrend(
    trendRequestsPerSpan(filters, options).pipe`STATS
      ${esql.col(p50)} = PERCENTILE(${durationMs}, 50),
      ${esql.col(p95)} = PERCENTILE(${durationMs}, 95),
      ${esql.col(average)} = AVG(${durationMs})
      BY ${esql.col(time)} = ${timeBucket()}`
  );
};

/**
 * The share of the requests with a known outcome that failed per bucket, from 0 to 1. A bucket
 * with no known outcome has no point.
 */
export const mobileRequestFailureRateTrendQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): string =>
  printTrend(
    trendRequestsPerSpan(filters, options).pipe`STATS
      failed = COUNT(*) WHERE is_failure,
      with_outcome = COUNT(*) WHERE has_outcome
      BY ${esql.col(time)} = ${timeBucket()}`.pipe`EVAL
      ${esql.col(failureRate)} = CASE(with_outcome > 0, TO_DOUBLE(failed) / with_outcome)`
      .pipe`KEEP ${esql.col(time)}, ${esql.col(failureRate)}`
  );

/**
 * The requests per bucket by the class of their status. `no_response` counts the network
 * failures: no status, with an error span status.
 */
export const mobileRequestStatusTrendQuery = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): string =>
  printTrend(
    trendRequestsPerSpan(filters, options).pipe`STATS
      ${esql.col(success)} = COUNT(*) WHERE http_status >= 200 AND http_status < 300,
      ${esql.col(redirect)} = COUNT(*) WHERE http_status >= 300 AND http_status < 400,
      ${esql.col(clientError)} = COUNT(*) WHERE is_4xx,
      ${esql.col(serverError)} = COUNT(*) WHERE is_5xx,
      ${esql.col(noResponse)} = COUNT(*) WHERE is_network_failure
      BY ${esql.col(time)} = ${timeBucket()}`
  );

/**
 * The column of `mobileRequestFilterSource` each page filter's options are read from, named as the
 * session summaries' filter fields are mapped.
 */
export const MOBILE_REQUEST_FILTER_COLUMNS: Readonly<Record<MobileFilterName, string>> = {
  release: 'request_release',
  os: 'request_os',
  osVersion: 'request_os_version',
  device: 'request_device',
  network: 'request_network',
  country: 'request_country',
  screen: 'request_screen',
};

/**
 * The app's HTTP request spans with the values the page's filters match on each: the source of the
 * Network tab's filter options, so a value is listed when a request has it, not when a session
 * ended on it. The OS version is the raw one, which the options query reads its major from. Spans
 * aren't grouped per request, as that grouping costs a read per span id; the options count them
 * with `MOBILE_REQUEST_FILTER_COUNT` instead.
 */
export const mobileRequestFilterSource = (
  filters: MobilePanelFilters,
  options: MobileRequestOptions
): ComposerQuery => {
  const { release, os, osVersion, device, network, country, screen } =
    MOBILE_REQUEST_FILTER_COLUMNS;
  return mobileHttpRequestSpans(filters, options).pipe`WHERE ${mobileColumn('spanId')} IS NOT NULL`
    .pipe`EVAL
      ${esql.col(release)} = ${MOBILE_FILTER_VALUES.release()},
      ${esql.col(os)} = ${MOBILE_FILTER_VALUES.os()},
      ${esql.col(osVersion)} = ${mobileColumn('osVersion')},
      ${esql.col(device)} = ${MOBILE_FILTER_VALUES.device()},
      ${esql.col(network)} = ${MOBILE_FILTER_VALUES.network()},
      ${esql.col(country)} = ${MOBILE_FILTER_VALUES.country()},
      ${esql.col(screen)} = ${MOBILE_FILTER_VALUES.screen()}`;
};

/**
 * Each filter option's requests: its distinct span ids, so a span exported twice counts once as on
 * the tables, approximately past a few thousand, which is enough to rank the options.
 */
export const MOBILE_REQUEST_FILTER_COUNT = `COUNT_DISTINCT(\`${OTEL_SPAN_ID}\`)`;

/**
 * The app's HTTP request spans with their two environment fields: the source of the Network tab's
 * environment picker, which lists where requests were made, most first.
 */
export const mobileRequestEnvironmentSource = (
  serviceName: string,
  { indices }: Pick<MobileRequestOptions, 'indices'>
): ComposerQuery =>
  mobileHttpRequestSpans({ serviceName }, { indices })
    .pipe`WHERE ${mobileColumn('spanId')} IS NOT NULL`;
