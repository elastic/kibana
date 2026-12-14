/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DURATION,
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  KIND,
  STATUS_CODE,
} from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { applicationConditions, type ApplicationQueryParams } from './application_esql';
import { TIME_BUCKETS } from './esql_values';
import {
  OTEL_TRACES_INDEX,
  SPAN_KIND_CLIENT,
  SPAN_STATUS_ERROR,
  attributeField,
} from './otel_data';
import { NULLIFY_UNMAPPED_FIELDS } from './otel_source_fields';

/** The columns of the Network trend queries' rows. */
export const NETWORK_TREND_COLUMNS = {
  time: 'time',
  p50: 'p50',
  p95: 'p95',
  average: 'average',
  failureRate: 'failure_rate',
  success: 'success',
  redirect: 'redirect',
  clientError: 'client_error',
  serverError: 'server_error',
  noResponse: 'no_response',
} as const;

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

const STATUS_FIELD = attributeField(HTTP_RESPONSE_STATUS_CODE);
const METHOD_FIELD = attributeField(HTTP_REQUEST_METHOD);

const ERROR_STATUS = `${STATUS_CODE} == ${escapeStringValue(SPAN_STATUS_ERROR)}`;
// A request without a response (e.g. a network error) has no status code, or the status 0 that an
// XMLHttpRequest reports, and an error span status.
const NO_RESPONSE = `((${STATUS_FIELD} IS NULL OR ${STATUS_FIELD} == 0) AND ${ERROR_STATUS})`;
/** A request with a known outcome: a response status, or an error span status. */
const HAS_OUTCOME = `(${STATUS_FIELD} IS NOT NULL OR ${ERROR_STATUS})`;
/** A failed request: an HTTP error status (4xx or 5xx), or an error span status, as in the requests table. */
const FAILED = `(${STATUS_FIELD} >= 400 OR ${ERROR_STATUS})`;

const statusClass = (from: number, to?: number): string =>
  to === undefined
    ? `${STATUS_FIELD} >= ${from}`
    : `${STATUS_FIELD} >= ${from} AND ${STATUS_FIELD} < ${to}`;

/** The `BUCKET` call of a trend's time axis, for a query that names the column itself. */
export const TIME_BUCKET_CALL = `BUCKET(@timestamp, ${TIME_BUCKETS}, ?_tstart, ?_tend)`;

const TIME_BUCKET = `${NETWORK_TREND_COLUMNS.time} = ${TIME_BUCKET_CALL}`;

/**
 * The HTTP requests of an application the Network trends count: the client spans with a method,
 * as the Overview's request KPIs do. Lens keeps the time range and fills `?_tstart` and `?_tend`.
 */
const requestLines = ({ serviceName, environment }: ApplicationQueryParams): string[] => [
  // OTel attributes that some index doesn't map read as null instead of failing the query.
  NULLIFY_UNMAPPED_FIELDS,
  `FROM ${OTEL_TRACES_INDEX}`,
  `| WHERE ${[
    ...applicationConditions({ serviceName, environment }),
    `${KIND} == ${escapeStringValue(SPAN_KIND_CLIENT)}`,
    `${METHOD_FIELD} IS NOT NULL`,
  ].join(' AND ')}`,
];

/** The median, 95th percentile and average duration of the HTTP requests per bucket, in milliseconds. */
export const requestLatencyTrendQuery = (params: ApplicationQueryParams): string => {
  const { time, p50, p95, average } = NETWORK_TREND_COLUMNS;
  return [
    ...requestLines(params),
    `| STATS ${p50} = PERCENTILE(${DURATION}, 50), ${p95} = PERCENTILE(${DURATION}, 95), ${average} = AVG(${DURATION}) BY ${TIME_BUCKET}`,
    // Span durations are in nanoseconds.
    `| EVAL ${p50} = ${p50} / ${NANOSECONDS_PER_MILLISECOND}, ${p95} = ${p95} / ${NANOSECONDS_PER_MILLISECOND}, ${average} = ${average} / ${NANOSECONDS_PER_MILLISECOND}`,
    `| SORT ${time}`,
  ].join('\n');
};

/**
 * The share of the HTTP requests with a known outcome that failed per bucket, from 0 to 1: an HTTP
 * error status (4xx or 5xx), or an error span status. A bucket without such a request has no point.
 */
export const requestFailureRateTrendQuery = (params: ApplicationQueryParams): string => {
  const { time, failureRate } = NETWORK_TREND_COLUMNS;
  return [
    ...requestLines(params),
    `| STATS failed = COUNT(*) WHERE ${FAILED}, with_outcome = COUNT(*) WHERE ${HAS_OUTCOME} BY ${TIME_BUCKET}`,
    `| EVAL ${failureRate} = CASE(with_outcome > 0, TO_DOUBLE(failed) / with_outcome)`,
    `| KEEP ${time}, ${failureRate}`,
    `| SORT ${time}`,
  ].join('\n');
};

/** The HTTP requests per bucket by the class of their response status, or no response. */
export const requestStatusTrendQuery = (params: ApplicationQueryParams): string => {
  const { time, success, redirect, clientError, serverError, noResponse } = NETWORK_TREND_COLUMNS;
  return [
    ...requestLines(params),
    `| STATS ${success} = COUNT(*) WHERE ${statusClass(200, 300)}, ${redirect} = COUNT(*) WHERE ${statusClass(
      300,
      400
    )}, ${clientError} = COUNT(*) WHERE ${statusClass(400, 500)}, ${serverError} = COUNT(*) WHERE ${statusClass(
      500
    )}, ${noResponse} = COUNT(*) WHERE ${NO_RESPONSE} BY ${TIME_BUCKET}`,
    `| SORT ${time}`,
  ].join('\n');
};
