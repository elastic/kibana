/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { esql, type ComposerQuery } from '@elastic/esql';
import { DURATION, HTTP_REQUEST_METHOD, KIND, OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import type { OverviewFilters, OverviewPercentile } from '../../../../common/overview_filters';
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
  SPAN_KIND_CLIENT,
} from '../../../../common/otel_data';
import {
  SOURCE_LOAD_EVENT_END_FIELD,
  SOURCE_SESSION_ID_FIELD,
} from '../../../../common/otel_source_fields';
import { cleanedValue } from '../../../../common/esql_values';
import { SESSION_RATE_COLUMN, sessionRateEval } from '../../../../common/session_sampling';
import {
  esqlDocumentConditions,
  esqlLogConditions,
  esqlFilterEvals,
  esqlPageLoadConditions,
} from '../../../../common/overview_filters_esql';
import {
  HTTP_REQUEST_CONDITIONS,
  HTTP_REQUEST_EVALS,
} from '../../../services/sessions/summary_queries';

/**
 * The row of `overviewKpisQuery`: what sampling doesn't skew. A column every document has null for
 * is left out of the response, so any can be missing.
 */
export interface OverviewKpisRow {
  load_time?: number | null;
  load_time_samples?: number;
  /** In nanoseconds, as the spans store it. */
  request_duration?: number | null;
}

/**
 * A row of `overviewKpiCountsQuery`: the counts of the documents of one session rate, each of which
 * stands for `1 / session_rate` times as many (`extrapolatedCount`).
 */
export interface OverviewKpiCountsRow {
  session_rate?: number;
  page_loads?: number;
  js_errors?: number;
  http_requests?: number;
  failed_http_requests?: number;
  sessions?: number;
  sessions_with_errors?: number;
}

const IS_JS_ERROR = `event == ${escapeStringValue(EVENT_EXCEPTION)}`;

const loadTimeStat = (percentile: OverviewPercentile) =>
  `load_time = PERCENTILE(${SOURCE_LOAD_EVENT_END_FIELD}, ${percentile}) WHERE is_page_load`;

const REQUEST_DURATION_STAT = `request_duration = AVG(${DURATION}) WHERE is_http_request`;

/**
 * The documents of both KPI queries: the `filter` of the request keeps the application, period,
 * environment and KQL. The selected filters narrow every document, the page every log (the HTTP
 * request spans carry the URL they request, not the page's route) and the URL text the page loads
 * only, as on the rest of the Overview. Sessions count every event's session, so a session with
 * only clicks counts too.
 */
const kpisDocuments = (filters: OverviewFilters): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const logConditions = esqlLogConditions(filters);
  const isPageLoad = [
    `event == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`,
    ...esqlPageLoadConditions(filters),
  ].join(' AND ');

  return [
    `FROM ${OTEL_TELEMETRY_LOGS_INDEX}, ${OTEL_TRACES_INDEX}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    // Spans have no event name.
    ...(logConditions.length > 0
      ? [`| WHERE ${OTEL_EVENT_NAME} IS NULL OR (${logConditions.join(' AND ')})`]
      : []),
    `| EVAL event = ${OTEL_EVENT_NAME},
       session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)},
       ${sessionRateEval()},
       ${HTTP_REQUEST_EVALS}`,
    `| EVAL is_page_load = ${isPageLoad},
       is_failed_request = ${HTTP_REQUEST_CONDITIONS.http_failed_request_count}`,
  ];
};

/** OTel attributes that one of the indices doesn't map read as null instead of failing the query. */
const withUnmappedAsNull = (query: string): ComposerQuery =>
  esql(query).addSetCommand('unmapped_fields', 'nullify');

/**
 * The load time and the request latency of one application's browser documents in one period.
 * Percentiles and averages are over the recorded sessions as they are, and only counts are scaled
 * (see `extrapolatedCount`).
 */
export const overviewKpisQuery = (
  filters: OverviewFilters,
  percentile: OverviewPercentile
): ComposerQuery => {
  return withUnmappedAsNull(
    [
      ...kpisDocuments(filters),
      `| STATS ${loadTimeStat(percentile)},
       load_time_samples = COUNT(${SOURCE_LOAD_EVENT_END_FIELD}) WHERE is_page_load,
       ${REQUEST_DURATION_STAT}`,
    ].join('\n')
  );
};

/** The row of `overviewTimingsQuery`. */
export type OverviewTimingsRow = Pick<OverviewKpisRow, 'load_time' | 'request_duration'>;

/** The timings an events query reads where the session summaries can't give them. */
export interface TimingsOptions {
  /** The load time, for summaries written before they kept the load times' histogram. */
  withLoadTime: boolean;
  /** The request latency, for summaries written before they kept the request durations. */
  withLatency: boolean;
}

/**
 * Only the timings the session summaries can't give, for summaries written before they kept them.
 * The summaries have the rest (`sessions_kpis.ts`).
 */
export const overviewTimingsQuery = (
  filters: OverviewFilters,
  percentile: OverviewPercentile,
  { withLoadTime, withLatency }: TimingsOptions
): ComposerQuery => {
  const stats = [
    ...(withLoadTime ? [loadTimeStat(percentile)] : []),
    ...(withLatency ? [REQUEST_DURATION_STAT] : []),
  ];
  return withUnmappedAsNull(
    [...kpisDocuments(filters), `| STATS ${stats.join(',\n       ')}`].join('\n')
  );
};

/**
 * The documents `overviewTimingsQuery` reads, as a filter Elasticsearch applies before ES|QL: the
 * page loads `withLoadTime` and the HTTP request spans `withLatency`, instead of every browser log
 * and span.
 */
export const timingsDocuments = ({
  withLoadTime,
  withLatency,
}: TimingsOptions): estypes.QueryDslQueryContainer => ({
  bool: {
    should: [
      ...(withLoadTime ? [{ term: { [OTEL_EVENT_NAME]: EVENT_NAVIGATION_TIMING } }] : []),
      ...(withLatency
        ? [
            {
              bool: {
                filter: [
                  { term: { [KIND]: SPAN_KIND_CLIENT } },
                  { exists: { field: HTTP_REQUEST_METHOD } },
                ],
              },
            },
          ]
        : []),
    ],
    minimum_should_match: 1,
  },
});

/**
 * The counts of the same documents per session rate. The route adds them up with each standing for
 * `1 / rate` times as many, as a session is sampled in as a whole and keeps its rate: the sessions
 * of a rate are distinct sessions of that rate, and a count over all of them needs the rates apart.
 */
export const overviewKpiCountsQuery = (filters: OverviewFilters): ComposerQuery => {
  return withUnmappedAsNull(
    [
      ...kpisDocuments(filters),
      `| STATS page_loads = COUNT(*) WHERE is_page_load,
       js_errors = COUNT(*) WHERE ${IS_JS_ERROR},
       http_requests = COUNT(*) WHERE ${HTTP_REQUEST_CONDITIONS.http_request_count},
       failed_http_requests = COUNT(*) WHERE is_failed_request,
       sessions = COUNT_DISTINCT(session_id),
       sessions_with_errors = COUNT_DISTINCT(session_id) WHERE ${IS_JS_ERROR} OR is_failed_request
       BY ${SESSION_RATE_COLUMN}`,
    ].join('\n')
  );
};
