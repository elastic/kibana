/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import {
  HTTP_REQUEST_METHOD,
  HTTP_RESPONSE_STATUS_CODE,
  KIND,
  STATUS_CODE,
  URL_FULL,
} from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { getVitalRating } from '../../../common/core_web_vitals';
import {
  JOURNEY_EVIDENCE_SESSIONS,
  JOURNEY_WATCH_SESSIONS,
  type JourneyStepError,
  type JourneyStepEvidence,
  type JourneyStepFailedRequest,
  type JourneyStepTarget,
} from '../../../common/journeys';
import {
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_EXCEPTION,
  EVENT_RAGE_CLICK,
  EVENT_WEB_VITAL,
  SPAN_KIND_CLIENT,
  SPAN_STATUS_ERROR,
} from '../../../common/otel_data';
import {
  SOURCE_CSS_SELECTOR_FIELD,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_EXCEPTION_MESSAGE_FIELD,
  SOURCE_EXCEPTION_TYPE_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../common/otel_source_fields';
import type { StepVisit } from './build_journey';
import { applicationConditions } from '../../../common/application_esql';
import { pageStepEvals, type JourneyQueryParams } from './journey_queries';

/** The top errors and elements a step lists. */
const TOP_EVIDENCE = 5;

/** The longest error message a step lists. */
const MAX_MESSAGE_LENGTH = 300;

/**
 * The most events the evidence query reads, of up to `JOURNEY_EVIDENCE_SESSIONS` sessions. A read
 * that reaches it leaves out the sessions it did not read in full (`isSessionReadOf`).
 */
export const STEP_EVIDENCE_ROWS = 10_000;

const EVIDENCE_EVENTS = [
  EVENT_EXCEPTION,
  EVENT_RAGE_CLICK,
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_WEB_VITAL,
];

/** The `event` of a row of `stepEvidenceQuery` that is a failed request, which is a span. */
export const FAILED_REQUEST_EVENT = 'failed_request';

/**
 * A row of `stepEvidenceQuery`: one error, failed request, frustration signal, or LCP or INP of a
 * session.
 */
export interface StepEvidenceRow {
  session: string;
  '@timestamp': string;
  /**
   * The page it happened on, encoded as a step; `null` for an event without a URL, and for a
   * request without the route of its page, whose URL is the request's.
   */
  step: string | null;
  event: string;
  error_type: string | null;
  error_message: string | null;
  selector: string | null;
  vital: string | null;
  vital_value: number | null;
  request_method?: string | null;
  request_url?: string | null;
  /** `null` for a request that got no response. */
  request_status?: number | null;
}

const texts = (values: readonly string[]): string => values.map(escapeStringValue).join(', ');

// A failed request is a client span with a method and an HTTP error status, or no response, as
// the Network tab counts one.
const FAILED_REQUEST = `(${KIND} == ${escapeStringValue(SPAN_KIND_CLIENT)} AND ${HTTP_REQUEST_METHOD} IS NOT NULL AND (TO_LONG(${HTTP_RESPONSE_STATUS_CODE}) >= 400 OR ${STATUS_CODE} == ${escapeStringValue(
  SPAN_STATUS_ERROR
)}))`;

/**
 * The JS errors, failed requests, frustration signals, LCPs and INPs of `sessionIds`, each with the
 * page it happened on as a step: session by session, so a capped read loses whole sessions, each
 * oldest first.
 */
export const stepEvidenceQuery = ({
  serviceName,
  indices,
  sessionIds,
}: Pick<JourneyQueryParams, 'serviceName' | 'indices'> & {
  sessionIds: readonly string[];
}): ComposerQuery =>
  esql(
    [
      `FROM ${indices.telemetryLogs}, ${indices.traces}`,
      `| WHERE ${[
        ...applicationConditions({ serviceName }),
        `${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})`,
        `(${SOURCE_EVENT_NAME_FIELD} IN (${texts(EVIDENCE_EVENTS)}) OR ${FAILED_REQUEST})`,
      ].join(' AND ')}`,
      ...pageStepEvals(),
      // A span's URL is its request's, so it is on a page only by the route the page had.
      `| EVAL is_request = COALESCE(${KIND} == ${escapeStringValue(SPAN_KIND_CLIENT)}, false)`,
      `| EVAL step = CASE(
          is_request, CASE(page_route IS NOT NULL AND page_route != "", CONCAT("page:", page_route), null),
          step
        )`,
      `| EVAL event = CASE(is_request, ${escapeStringValue(FAILED_REQUEST_EVENT)}, TO_STRING(${SOURCE_EVENT_NAME_FIELD})),
          request_method = TO_STRING(${HTTP_REQUEST_METHOD}),
          request_url = TO_STRING(${URL_FULL}),
          request_status = TO_LONG(${HTTP_RESPONSE_STATUS_CODE}),
          error_type = TO_STRING(${SOURCE_EXCEPTION_TYPE_FIELD}),
          error_message = SUBSTRING(TO_STRING(${SOURCE_EXCEPTION_MESSAGE_FIELD}), 1, ${MAX_MESSAGE_LENGTH}),
          selector = TO_STRING(${SOURCE_CSS_SELECTOR_FIELD}),
          vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})),
          vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})`,
      `| WHERE event != ${escapeStringValue(EVENT_WEB_VITAL)} OR vital IN ("lcp", "inp")`,
      `| SORT session ASC, @timestamp ASC`,
      `| LIMIT ${STEP_EVIDENCE_ROWS}`,
      `| KEEP session, @timestamp, step, event, error_type, error_message, selector, vital, vital_value, request_method, request_url, request_status`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/** The sessions whose evidence is read: a session's visits all count, of at most this many. */
export const evidenceSessionsOf = (visits: readonly StepVisit[]): string[] =>
  [...new Set(visits.map(({ session }) => session))].slice(0, JOURNEY_EVIDENCE_SESSIONS);

/**
 * Whether the evidence query's rows hold all of a session's events. The query reads the sessions
 * in the order of their ids' bytes, as ES|QL sorts strings, so a read that reached
 * `STEP_EVIDENCE_ROWS` holds every session before its last one in full and none of those after.
 */
export const isSessionReadOf = (
  rows: readonly StepEvidenceRow[]
): ((session: string) => boolean) => {
  if (rows.length < STEP_EVIDENCE_ROWS) {
    return () => true;
  }
  const last = Buffer.from(rows[rows.length - 1].session);
  return (session) => Buffer.compare(Buffer.from(session), last) < 0;
};

/**
 * Whether an event happened during a visit: from its start until the session went on, on the page
 * of the visit (a click's or an action's, or the page itself). A page load's own events count from
 * when its page started loading, as an error thrown or an LCP painted before its navigation was
 * logged is still its own. An event without a page, or a visit without one, counts when the visit's
 * end is known: its next step, or the end of the session for its last step.
 */
const isDuring = (row: StepEvidenceRow, time: number, visit: StepVisit): boolean => {
  const isOnPage = row.step !== null && row.step === visit.page;
  const start = isOnPage ? (visit.loadingSince ?? visit.at) : visit.at;
  if (time < start || (visit.until !== undefined && time >= visit.until)) {
    return false;
  }
  // Without a page, an event is placed by its time only, which needs where the visit ends: at the
  // next step, or at the end of the session.
  return row.step === null || visit.page === undefined
    ? visit.until !== undefined || visit.ended === true
    : isOnPage;
};

const percentile75 = (values: number[]): number | null => {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.75) - 1)];
};

/** At most the sessions a list of sessions takes to watch. */
export const sessionsToWatch = (sessions: Iterable<string>): string[] =>
  [...sessions].slice(0, JOURNEY_WATCH_SESSIONS);

const topBySessions = <T>(
  sessionsByKey: Map<string, { value: T; sessions: Set<string> }>
): Array<T & { sessions: number; sessionIds: string[] }> =>
  [...sessionsByKey.values()]
    .map(({ value, sessions }) => ({
      ...value,
      sessions: sessions.size,
      sessionIds: sessionsToWatch(sessions),
    }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, TOP_EVIDENCE);

const addTo = <T>(
  map: Map<string, { value: T; sessions: Set<string> }>,
  key: string,
  value: T,
  session: string
) => {
  const entry = map.get(key) ?? { value, sessions: new Set<string>() };
  entry.sessions.add(session);
  map.set(key, entry);
};

/**
 * The path of a request's URL, each segment that looks like an id (it has a digit, or is a long hex
 * string) as `{id}`, so the calls of one endpoint are one row; `null` without a URL.
 */
export const requestPathOf = (url: string | null | undefined): string | null => {
  if (!url) {
    return null;
  }
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0];
  }
  return path
    .split('/')
    .map((segment) => (/\d/.test(segment) || /^[0-9a-f]{16,}$/i.test(segment) ? '{id}' : segment))
    .join('/');
};

export interface StepEvidence {
  evidence: JourneyStepEvidence;
  /** The sessions with an error or a frustration signal during their visit. */
  troubledSessions: Set<string>;
  /** Those with an error, those with a failed request, and those with a frustration signal. */
  errorSessions: Set<string>;
  failedRequestSessions: Set<string>;
  frustratedSessions: Set<string>;
}

/**
 * What the visits' sessions ran into while on their step, from `stepEvidenceQuery`'s rows. Only the
 * sessions the rows hold in full count, so a capped read shrinks the sample, not the shares.
 */
export const toStepEvidence = (
  visits: readonly StepVisit[],
  rows: readonly StepEvidenceRow[]
): StepEvidence => {
  const sessions = new Set(evidenceSessionsOf(visits).filter(isSessionReadOf(rows)));
  const visitsOf = new Map<string, StepVisit[]>();
  for (const visit of visits) {
    if (sessions.has(visit.session)) {
      visitsOf.set(visit.session, [...(visitsOf.get(visit.session) ?? []), visit]);
    }
  }

  const errorSessions = new Set<string>();
  const failedRequestSessions = new Set<string>();
  const frustratedSessions = new Set<string>();
  const failedRequests = new Map<
    string,
    {
      method: string | null;
      path: string | null;
      statuses: Map<number | null, number>;
      sessions: Set<string>;
    }
  >();
  const lcpSessions = new Set<string>();
  const poorLcpSessions = new Set<string>();
  const errors = new Map<
    string,
    { value: Omit<JourneyStepError, 'sessions' | 'sessionIds'>; sessions: Set<string> }
  >();
  const targets = new Map<
    string,
    { value: Omit<JourneyStepTarget, 'sessions' | 'sessionIds'>; sessions: Set<string> }
  >();
  const clicks = { rage: 0, dead: 0, error: 0 };
  const lcp: number[] = [];
  const inp: number[] = [];

  for (const row of rows) {
    const time = Date.parse(row['@timestamp']);
    const during = (visitsOf.get(row.session) ?? []).some((visit) => isDuring(row, time, visit));
    if (!during) {
      continue;
    }
    switch (row.event) {
      case EVENT_EXCEPTION:
        errorSessions.add(row.session);
        addTo(
          errors,
          JSON.stringify([row.error_type, row.error_message]),
          { type: row.error_type, message: row.error_message },
          row.session
        );
        break;
      case FAILED_REQUEST_EVENT: {
        failedRequestSessions.add(row.session);
        const method = row.request_method ?? null;
        const path = requestPathOf(row.request_url);
        const key = JSON.stringify([method, path]);
        const request = failedRequests.get(key) ?? {
          method,
          path,
          statuses: new Map<number | null, number>(),
          sessions: new Set<string>(),
        };
        const status = row.request_status ?? null;
        request.statuses.set(status, (request.statuses.get(status) ?? 0) + 1);
        request.sessions.add(row.session);
        failedRequests.set(key, request);
        break;
      }
      case EVENT_RAGE_CLICK:
      case EVENT_DEAD_CLICK:
      case EVENT_ERROR_CLICK:
        frustratedSessions.add(row.session);
        clicks[
          row.event === EVENT_RAGE_CLICK
            ? 'rage'
            : row.event === EVENT_DEAD_CLICK
              ? 'dead'
              : 'error'
        ]++;
        if (row.selector) {
          addTo(targets, row.selector, { selector: row.selector }, row.session);
        }
        break;
      case EVENT_WEB_VITAL:
        if (row.vital_value === null) {
          break;
        }
        if (row.vital === 'lcp') {
          lcp.push(row.vital_value);
          lcpSessions.add(row.session);
          if (getVitalRating('lcp', row.vital_value) === 'poor') {
            poorLcpSessions.add(row.session);
          }
        } else if (row.vital === 'inp') {
          inp.push(row.vital_value);
        }
        break;
    }
  }

  return {
    evidence: {
      sessions: sessions.size,
      jsErrorSessions: errorSessions.size,
      topErrors: topBySessions(errors),
      failedRequestSessions: failedRequestSessions.size,
      topFailedRequests: [...failedRequests.values()]
        .map(({ method, path, statuses, sessions: requestSessions }): JourneyStepFailedRequest => ({
          method,
          path,
          statuses: [...statuses].sort(([, a], [, b]) => b - a).map(([status]) => status),
          sessions: requestSessions.size,
          sessionIds: sessionsToWatch(requestSessions),
        }))
        .sort((a, b) => b.sessions - a.sessions)
        .slice(0, TOP_EVIDENCE),
      frustratedSessions: frustratedSessions.size,
      rageClicks: clicks.rage,
      deadClicks: clicks.dead,
      errorClicks: clicks.error,
      topTargets: topBySessions(targets),
      lcpP75Ms: percentile75(lcp),
      inpP75Ms: percentile75(inp),
      lcpSessions: lcpSessions.size,
      poorLcpSessions: poorLcpSessions.size,
    },
    troubledSessions: new Set([...errorSessions, ...frustratedSessions]),
    errorSessions,
    failedRequestSessions,
    frustratedSessions,
  };
};
