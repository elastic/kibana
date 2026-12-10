/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { applicationConditions } from './application_esql';
import { cleanedValue, TIME_BUCKETS } from './esql_values';
import { OTEL_TELEMETRY_LOGS_INDEX, OTEL_TRACES_INDEX } from './otel_data';
import { NULLIFY_UNMAPPED_FIELDS, SOURCE_SESSION_ID_FIELD } from './otel_source_fields';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from './overview_filters_esql';
import { SESSION_RATE_COLUMN, sessionRateEval } from './session_sampling';
import type { VitalTrendQueryParams } from './vitals_trend_esql';

/** The columns of `sessionsTrendQuery`'s rows. */
export const SESSIONS_TREND_COLUMNS = { time: 'time', sessions: 'sessions' } as const;

/**
 * The sessions with any event per bucket of the time range, for a Lens chart: Lens keeps the time
 * range and the KQL query, and fills `?_tstart` and `?_tend`. Like the KPI row's sessions, it counts
 * the logs and the HTTP request spans, so a session with only clicks counts too, and the selected
 * filters narrow every document, the page the logs only. A session that spans buckets counts in
 * each, so the points do not add up to the sessions of the range.
 *
 * Each sampled session stands for `1 / rate` times as many (`session.sampling_rate`), so the
 * sessions are counted per bucket and rate, then added up with that weight.
 */
export const sessionsTrendQuery = ({
  serviceName,
  environment,
  filters = {},
}: VitalTrendQueryParams): string => {
  const { time, sessions } = SESSIONS_TREND_COLUMNS;
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  const logConditions = esqlLogConditions(filters);

  return [
    // OTel attributes that some index doesn't map read as null instead of failing the query.
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${OTEL_TELEMETRY_LOGS_INDEX}, ${OTEL_TRACES_INDEX}`,
    `| WHERE ${applicationConditions({ serviceName, environment }).join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    // Spans have no event name.
    ...(logConditions.length > 0
      ? [`| WHERE ${OTEL_EVENT_NAME} IS NULL OR (${logConditions.join(' AND ')})`]
      : []),
    `| EVAL session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}, ${sessionRateEval()}`,
    `| STATS ${sessions} = COUNT_DISTINCT(session_id) BY ${time} = BUCKET(@timestamp, ${TIME_BUCKETS}, ?_tstart, ?_tend), ${SESSION_RATE_COLUMN}`,
    `| STATS ${sessions} = ROUND(SUM(${sessions} / ${SESSION_RATE_COLUMN})) BY ${time}`,
    `| SORT ${time}`,
  ].join('\n');
};
