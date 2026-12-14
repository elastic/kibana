/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import type { CORE_WEB_VITAL } from '../../../../common/core_web_vitals';
import { TIME_BUCKETS, cleanedValue } from '../../../../common/esql_values';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  PAGE_VIEW_EVENTS,
} from '../../../../common/otel_data';
import {
  SOURCE_APP_VERSION_FIELDS,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../../common/otel_source_fields';
import { applicationEvents } from '../../frustration/utils/frustration_esql';

/** The application and environment the dashboard shows; the time range comes from the dashboard. */
export interface VersionsQueryParams {
  serviceName: string;
  /** Empty for all environments. */
  environment: string;
  /** The index expressions the panels read, remote clusters' included. */
  indices: DigitalExperienceIndices;
}

/**
 * The most rows a chart reads: ES|QL cuts a query without a `LIMIT` to 1,000 rows, and sorted by
 * time that would drop the latest buckets of an application with many versions.
 */
const SERIES_ROWS = 10000;

/** The version of a document, as the Overview reads it: the resource attribute's, else the event's. */
const VERSION_EVAL = `version = COALESCE(${SOURCE_APP_VERSION_FIELDS.map(cleanedValue).join(', ')})`;
const SESSION_EVAL = `session = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`;
const VITAL_EVALS = `vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})),
       vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})`;

const isEvent = (event: string): string =>
  `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(event)}`;

const eventsIn = (events: readonly string[]): string =>
  `${SOURCE_EVENT_NAME_FIELD} IN (${events.map(escapeStringValue).join(', ')})`;

const TIME_BUCKET = `time = BUCKET(@timestamp, ${TIME_BUCKETS}, ?_tstart, ?_tend)`;

/**
 * The sessions with a page view or a page load per version and bucket of the time range: how a release spreads,
 * and how the version before it fades.
 */
export const sessionsByVersionQuery = (params: VersionsQueryParams): string =>
  `${applicationEvents(params)}
  AND ${eventsIn([...PAGE_VIEW_EVENTS, EVENT_NAVIGATION_TIMING])}
| EVAL ${VERSION_EVAL}, ${SESSION_EVAL}
| WHERE version IS NOT NULL AND session IS NOT NULL
| STATS sessions = COUNT_DISTINCT(session) BY ${TIME_BUCKET}, version
| SORT time
| LIMIT ${SERIES_ROWS}`;

/** The 75th percentile of one core web vital per version and bucket of the time range. */
export const vitalByVersionQuery = (
  params: VersionsQueryParams,
  vital: typeof CORE_WEB_VITAL.lcp | typeof CORE_WEB_VITAL.inp | typeof CORE_WEB_VITAL.cls
): string =>
  `${applicationEvents(params)}
  AND ${isEvent(EVENT_WEB_VITAL)}
| EVAL ${VERSION_EVAL}, ${VITAL_EVALS}
| WHERE version IS NOT NULL AND vital == "${vital}" AND vital_value IS NOT NULL
| STATS p75 = PERCENTILE(vital_value, 75) BY ${TIME_BUCKET}, version
| SORT time
| LIMIT ${SERIES_ROWS}`;

/** The JS errors per page load of each version and bucket of the time range. */
export const jsErrorsByVersionQuery = (params: VersionsQueryParams): string =>
  `${applicationEvents(params)}
  AND ${eventsIn([EVENT_NAVIGATION_TIMING, EVENT_EXCEPTION])}
| EVAL ${VERSION_EVAL}
| WHERE version IS NOT NULL
| STATS errors = COUNT(*) WHERE ${isEvent(EVENT_EXCEPTION)},
        loads = COUNT(*) WHERE ${isEvent(EVENT_NAVIGATION_TIMING)}
    BY ${TIME_BUCKET}, version
| EVAL errors_per_load = CASE(loads > 0, TO_DOUBLE(errors) / loads)
| KEEP time, version, errors_per_load
| SORT time
| LIMIT ${SERIES_ROWS}`;
