/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { DURATION, OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import type { OverviewFilters, OverviewPercentile } from '../../../../common/overview_filters';
import { EVENT_EXCEPTION, EVENT_NAVIGATION_TIMING } from '../../../../common/otel_data';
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
  esqlPageViewCondition,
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

/** The counts of one period, over every session. */
export type KpiCounts = Required<Omit<OverviewKpiCountsRow, 'session_rate'>>;

export const IS_JS_ERROR = `event == ${escapeStringValue(EVENT_EXCEPTION)}`;

/**
 * The documents of both KPI queries: the `filter` of the request keeps the application, period,
 * environment and KQL. The selected filters narrow every document, the page every log (the HTTP
 * request spans carry the URL they request, not the page's route) and the URL text the page loads
 * only, as on the rest of the Overview. Sessions count every event's session, so a session with
 * only clicks counts too.
 */
export const kpisDocuments = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices
): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const logConditions = esqlLogConditions(filters);
  const isPageLoad = [
    `event == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`,
    ...esqlPageLoadConditions(filters),
  ].join(' AND ');

  return [
    `FROM ${indices.telemetryLogs}, ${indices.traces}`,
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
  percentile: OverviewPercentile,
  indices: DigitalExperienceIndices
): ComposerQuery => {
  const loadTime = `TO_DOUBLE(${SOURCE_LOAD_EVENT_END_FIELD})`;
  return withUnmappedAsNull(
    [
      ...kpisDocuments(filters, indices),
      `| STATS load_time = PERCENTILE(${loadTime}, ${percentile}) WHERE is_page_load,
       load_time_samples = COUNT(${loadTime}) WHERE is_page_load,
       request_duration = AVG(${DURATION}) WHERE is_http_request`,
    ].join('\n')
  );
};

/**
 * The counts of the same documents per session rate. The route adds them up with each standing for
 * `1 / rate` times as many, as a session is sampled in as a whole and keeps its rate: the sessions
 * of a rate are distinct sessions of that rate, and a count over all of them needs the rates apart.
 *
 * With a page filter, the sessions are those that viewed the page (`esqlPageViewCondition`), not
 * every session with an event: the HTTP request spans carry no page, and the URL text narrows page
 * loads only. A session is then counted once as a whole, with an error of any kind it had.
 */
export const overviewKpiCountsQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices
): ComposerQuery => {
  const pageView = esqlPageViewCondition(filters);
  const counts = [
    'page_loads = COUNT(*) WHERE is_page_load',
    `js_errors = COUNT(*) WHERE ${IS_JS_ERROR}`,
    `http_requests = COUNT(*) WHERE ${HTTP_REQUEST_CONDITIONS.http_request_count}`,
    'failed_http_requests = COUNT(*) WHERE is_failed_request',
  ];
  if (pageView) {
    return withUnmappedAsNull(
      [
        ...kpisDocuments(filters, indices),
        `| STATS ${counts.join(',\n       ')},
       page_views = COUNT(*) WHERE ${pageView},
       errors = COUNT(*) WHERE ${IS_JS_ERROR} OR is_failed_request
       BY session_id, ${SESSION_RATE_COLUMN}`,
        `| STATS page_loads = SUM(page_loads),
       js_errors = SUM(js_errors),
       http_requests = SUM(http_requests),
       failed_http_requests = SUM(failed_http_requests),
       sessions = COUNT(*) WHERE session_id IS NOT NULL AND page_views > 0,
       sessions_with_errors = COUNT(*) WHERE session_id IS NOT NULL AND page_views > 0 AND errors > 0
       BY ${SESSION_RATE_COLUMN}`,
      ].join('\n')
    );
  }
  return withUnmappedAsNull(
    [
      ...kpisDocuments(filters, indices),
      `| STATS ${counts.join(',\n       ')},
       sessions = COUNT_DISTINCT(session_id),
       sessions_with_errors = COUNT_DISTINCT(session_id) WHERE ${IS_JS_ERROR} OR is_failed_request
       BY ${SESSION_RATE_COLUMN}`,
    ].join('\n')
  );
};
