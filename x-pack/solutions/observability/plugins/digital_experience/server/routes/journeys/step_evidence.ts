/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { escapeStringValue } from '@kbn/esql-utils';
import { getVitalRating } from '../../../common/core_web_vitals';
import {
  JOURNEY_EVIDENCE_SESSIONS,
  JOURNEY_WATCH_SESSIONS,
  type JourneyStepError,
  type JourneyStepEvidence,
  type JourneyStepTarget,
} from '../../../common/journeys';
import {
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_EXCEPTION,
  EVENT_RAGE_CLICK,
  EVENT_WEB_VITAL,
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

/** A row of `stepEvidenceQuery`: one error, frustration signal or LCP or INP of a session. */
export interface StepEvidenceRow {
  session: string;
  '@timestamp': string;
  /** The page it happened on, encoded as a step; `null` for an event without a URL. */
  step: string | null;
  event: string;
  error_type: string | null;
  error_message: string | null;
  selector: string | null;
  vital: string | null;
  vital_value: number | null;
}

const texts = (values: readonly string[]): string => values.map(escapeStringValue).join(', ');

/**
 * The JS errors, frustration signals, LCPs and INPs of `sessionIds`, each with the page it happened
 * on as a step: session by session, so a capped read loses whole sessions, each oldest first.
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
      `FROM ${indices.telemetryLogs}`,
      `| WHERE ${[
        ...applicationConditions({ serviceName }),
        `${SOURCE_SESSION_ID_FIELD} IN (${texts(sessionIds)})`,
        `${SOURCE_EVENT_NAME_FIELD} IN (${texts(EVIDENCE_EVENTS)})`,
      ].join(' AND ')}`,
      ...pageStepEvals(),
      `| EVAL event = TO_STRING(${SOURCE_EVENT_NAME_FIELD}),
          error_type = TO_STRING(${SOURCE_EXCEPTION_TYPE_FIELD}),
          error_message = SUBSTRING(TO_STRING(${SOURCE_EXCEPTION_MESSAGE_FIELD}), 1, ${MAX_MESSAGE_LENGTH}),
          selector = TO_STRING(${SOURCE_CSS_SELECTOR_FIELD}),
          vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})),
          vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})`,
      `| WHERE event != ${escapeStringValue(EVENT_WEB_VITAL)} OR vital IN ("lcp", "inp")`,
      `| SORT session ASC, @timestamp ASC`,
      `| LIMIT ${STEP_EVIDENCE_ROWS}`,
      `| KEEP session, @timestamp, step, event, error_type, error_message, selector, vital, vital_value`,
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
 * end is known.
 */
const isDuring = (row: StepEvidenceRow, time: number, visit: StepVisit): boolean => {
  const isOnPage = row.step !== null && row.step === visit.page;
  const start = isOnPage ? (visit.loadingSince ?? visit.at) : visit.at;
  if (time < start || (visit.until !== undefined && time >= visit.until)) {
    return false;
  }
  return row.step === null || visit.page === undefined ? visit.until !== undefined : isOnPage;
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

export interface StepEvidence {
  evidence: JourneyStepEvidence;
  /** The sessions with an error or a frustration signal during their visit. */
  troubledSessions: Set<string>;
  /** Those with an error, and those with a frustration signal. */
  errorSessions: Set<string>;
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
  const frustratedSessions = new Set<string>();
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
    frustratedSessions,
  };
};
