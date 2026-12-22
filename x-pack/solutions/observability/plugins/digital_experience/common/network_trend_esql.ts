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
import { partitionFilterValues, type FilterValue } from './filter_values';
import {
  OTEL_TRACES_INDEX,
  SPAN_KIND_CLIENT,
  SPAN_STATUS_ERROR,
  attributeField,
} from './otel_data';
import { NULLIFY_UNMAPPED_FIELDS, SOURCE_URL_FIELD } from './otel_source_fields';
import { esqlDocumentConditions, esqlFilterEvals } from './overview_filters_esql';
import { SESSION_WEIGHT_COLUMN, sessionWeightEval } from './session_sampling';
import { networkDomainPattern, NETWORK_STATUS_CODE, type NetworkFilterName } from './tab_facets';

export interface NetworkTrendQueryParams extends ApplicationQueryParams {
  filters?: Partial<Record<NetworkFilterName, FilterValue[]>>;
}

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
const DOMAIN_PATTERN = networkDomainPattern('grok');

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

const exactConditions = (field: string, values: FilterValue[] = []): string[] => {
  const { include, exclude } = partitionFilterValues(
    field === STATUS_FIELD ? values.filter(({ value }) => NETWORK_STATUS_CODE.test(value)) : values
  );
  const literal = (value: string): string => {
    if (field === STATUS_FIELD) {
      return String(Number(value));
    }
    return escapeStringValue(field === 'filter_domain' ? value.toLowerCase() : value);
  };
  const matching = (items: string[]) => `${field} IN (${items.map(literal).join(', ')})`;
  return [
    ...(include.length ? [matching(include)] : []),
    ...(exclude.length ? [`(${field} IS NULL OR NOT ${matching(exclude)})`] : []),
  ];
};

/**
 * The HTTP requests of an application the Network trends count: the client spans with a method,
 * as the Overview's request KPIs do. Lens keeps the time range and fills `?_tstart` and `?_tend`.
 */
const requestLines = ({
  serviceName,
  environment,
  filters = {},
}: NetworkTrendQueryParams): string[] => {
  const { browser, os, country, method, statusCode, domain, requestUrl } = filters;
  const shared = { browser, os, country };
  const conditions = [
    ...applicationConditions({ serviceName, environment }),
    `${KIND} == ${escapeStringValue(SPAN_KIND_CLIENT)}`,
    `${METHOD_FIELD} IS NOT NULL`,
    ...exactConditions(METHOD_FIELD, method),
    ...exactConditions(STATUS_FIELD, statusCode),
    ...exactConditions(SOURCE_URL_FIELD, requestUrl),
  ];
  const evals = esqlFilterEvals(shared);
  if (domain?.length) {
    evals.push(`filter_url = TO_LOWER(TO_STRING(${SOURCE_URL_FIELD}))`);
  }
  const derivedConditions = [
    ...esqlDocumentConditions(shared),
    ...exactConditions('filter_domain', domain),
  ];
  return [
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${OTEL_TRACES_INDEX}`,
    `| WHERE ${conditions.join(' AND ')}`,
    ...(evals.length ? [`| EVAL ${evals.join(', ')}`] : []),
    ...(domain?.length ? [`| GROK filter_url ${escapeStringValue(DOMAIN_PATTERN)}`] : []),
    ...(derivedConditions.length ? [`| WHERE ${derivedConditions.join(' AND ')}`] : []),
  ];
};

/** The median, 95th percentile and average duration of the HTTP requests per bucket, in milliseconds. */
export const requestLatencyTrendQuery = (params: NetworkTrendQueryParams): string => {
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
 * error status (4xx or 5xx), or an error span status, weighted by session sampling rate. A bucket
 * without such a request has no point.
 */
export const requestFailureRateTrendQuery = (params: NetworkTrendQueryParams): string => {
  const { time, failureRate } = NETWORK_TREND_COLUMNS;
  const sum = `SUM(${SESSION_WEIGHT_COLUMN})`;
  return [
    ...requestLines(params),
    `| EVAL ${sessionWeightEval()}`,
    `| STATS failed = ${sum} WHERE ${FAILED}, with_outcome = ${sum} WHERE ${HAS_OUTCOME} BY ${TIME_BUCKET}`,
    `| EVAL ${failureRate} = CASE(with_outcome > 0, COALESCE(failed, 0.0) / with_outcome)`,
    `| KEEP ${time}, ${failureRate}`,
    `| SORT ${time}`,
  ].join('\n');
};

/** The HTTP requests per bucket by the class of their response status, or no response, extrapolated for session sampling. */
export const requestStatusTrendQuery = (params: NetworkTrendQueryParams): string => {
  const { time, success, redirect, clientError, serverError, noResponse } = NETWORK_TREND_COLUMNS;
  const sum = `SUM(${SESSION_WEIGHT_COLUMN})`;
  const rounded = [success, redirect, clientError, serverError, noResponse]
    .map((column) => `${column} = ROUND(COALESCE(${column}, 0.0))`)
    .join(', ');
  return [
    ...requestLines(params),
    `| EVAL ${sessionWeightEval()}`,
    `| STATS ${success} = ${sum} WHERE ${statusClass(200, 300)}, ${redirect} = ${sum} WHERE ${statusClass(
      300,
      400
    )}, ${clientError} = ${sum} WHERE ${statusClass(400, 500)}, ${serverError} = ${sum} WHERE ${statusClass(
      500
    )}, ${noResponse} = ${sum} WHERE ${NO_RESPONSE} BY ${TIME_BUCKET}`,
    `| EVAL ${rounded}`,
    `| SORT ${time}`,
  ].join('\n');
};
