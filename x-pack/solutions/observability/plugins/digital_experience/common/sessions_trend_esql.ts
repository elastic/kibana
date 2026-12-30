/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { applicationConditions } from './application_esql';
import { cleanedValue, TIME_BUCKETS } from './esql_values';
import type { DigitalExperienceIndices } from './indices';
import { NULLIFY_UNMAPPED_FIELDS, SOURCE_SESSION_ID_FIELD } from './otel_source_fields';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
  esqlPageViewCondition,
} from './overview_filters_esql';
import { SESSION_RATE_COLUMN, SESSION_SAMPLING_RATE, sessionRateEval } from './session_sampling';
import type { VitalTrendQueryParams } from './vitals_trend_esql';

/** The columns of `sessionsTrendQuery`'s rows. */
export const SESSIONS_TREND_COLUMNS = { time: 'time', sessions: 'sessions' } as const;

const sessionsPerBucket = (sessionId: string, timestamp: string): string[] => {
  const { time, sessions } = SESSIONS_TREND_COLUMNS;
  return [
    `| STATS ${sessions} = COUNT_DISTINCT(${sessionId}) BY ${time} = BUCKET(${timestamp}, ${TIME_BUCKETS}, ?_tstart, ?_tend), ${SESSION_RATE_COLUMN}`,
    `| STATS ${sessions} = ROUND(SUM(${sessions} / ${SESSION_RATE_COLUMN})) BY ${time}`,
    `| SORT ${time}`,
  ];
};

/**
 * The sessions with any event per bucket of the time range, for a Lens chart: Lens keeps the time
 * range and the KQL query, and fills `?_tstart` and `?_tend`. Like the KPI row's sessions, it counts
 * the logs and the HTTP request spans, so a session with only clicks counts too, and the selected
 * filters narrow every document, the page the logs only; with a page filter, the sessions are those
 * that viewed the page (`esqlPageViewCondition`). A session that spans buckets counts in
 * each, so the points do not add up to the sessions of the range.
 *
 * Each sampled session stands for `1 / rate` times as many (`session.sampling_rate`), so the
 * sessions are counted per bucket and rate, then added up with that weight.
 */
export const sessionsTrendQuery = ({
  serviceName,
  environment,
  filters = {},
  indices,
}: VitalTrendQueryParams): string => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const logConditions = esqlLogConditions(filters);
  const pageView = esqlPageViewCondition(filters);

  return [
    // OTel attributes that some index doesn't map read as null instead of failing the query.
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.telemetryLogs}, ${indices.traces}`,
    `| WHERE ${applicationConditions({ serviceName, environment }).join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    // Spans have no event name.
    ...(logConditions.length > 0
      ? [`| WHERE ${OTEL_EVENT_NAME} IS NULL OR (${logConditions.join(' AND ')})`]
      : []),
    // With a page filter, the sessions are those that viewed the page: not those of the spans or
    // of the logs of other pages, which the page route doesn't narrow
    ...(pageView ? [`| WHERE ${pageView}`] : []),
    `| EVAL session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}, ${sessionRateEval()}`,
    ...sessionsPerBucket('session_id', '@timestamp'),
  ].join('\n');
};

/** Only the first and last event times are known; a session can be idle between them. */
export const sessionsTrendSummariesQuery = (indices: DigitalExperienceIndices): string => {
  const rate = SESSION_SAMPLING_RATE;
  return [
    `FROM ${indices.browserSessions}`,
    // Cast the parameters so Lens doesn't add a range filter on just one endpoint.
    `| WHERE event_count > 0 AND end_time >= TO_DATETIME(?_tstart) AND start_time <= TO_DATETIME(?_tend)`,
    `| EVAL ${SESSION_RATE_COLUMN} = CASE(${rate} > 0 AND ${rate} <= 1, ${rate}, 1.0), activity_time = MV_APPEND(start_time, end_time)`,
    `| MV_EXPAND activity_time`,
    `| WHERE activity_time >= TO_DATETIME(?_tstart) AND activity_time <= TO_DATETIME(?_tend)`,
    ...sessionsPerBucket('session.id', 'activity_time'),
  ].join('\n');
};
