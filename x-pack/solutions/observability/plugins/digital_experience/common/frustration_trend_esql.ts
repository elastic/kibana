/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { applicationConditions } from './application_esql';
import type { ApplicationQueryParams } from './application_esql';
import { TIME_BUCKETS } from './esql_values';
import {
  EVENT_DEAD_CLICK,
  EVENT_ERROR_CLICK,
  EVENT_RAGE_CLICK,
  FRUSTRATION_EVENTS,
  OTEL_TELEMETRY_LOGS_INDEX,
} from './otel_data';
import { NULLIFY_UNMAPPED_FIELDS, SOURCE_EVENT_NAME_FIELD } from './otel_source_fields';

/** The columns of `frustrationTrendQuery`'s rows. */
export const FRUSTRATION_TREND_COLUMNS = {
  time: 'time',
  rage: 'rage_clicks',
  error: 'error_clicks',
  dead: 'dead_clicks',
} as const;

/**
 * The rage, error and dead clicks of the application per bucket of the time range, for a Lens
 * chart: Lens keeps the time range and the KQL query, and fills `?_tstart` and `?_tend`.
 */
export const frustrationTrendQuery = ({ serviceName, environment }: ApplicationQueryParams): string => {
  const { time, rage, error, dead } = FRUSTRATION_TREND_COLUMNS;
  const countOf = (event: string) => `COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(event)}`;
  return [
    // OTel attributes that some index doesn't map read as null instead of failing the query.
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${OTEL_TELEMETRY_LOGS_INDEX}`,
    `| WHERE ${applicationConditions({ serviceName, environment }).join(' AND ')}`,
    `| WHERE ${SOURCE_EVENT_NAME_FIELD} IN (${FRUSTRATION_EVENTS.map(escapeStringValue).join(', ')})`,
    `| STATS ${rage} = ${countOf(EVENT_RAGE_CLICK)}, ${error} = ${countOf(EVENT_ERROR_CLICK)}, ${dead} = ${countOf(EVENT_DEAD_CLICK)} BY ${time} = BUCKET(@timestamp, ${TIME_BUCKETS}, ?_tstart, ?_tend)`,
    `| SORT ${time}`,
  ].join('\n');
};
