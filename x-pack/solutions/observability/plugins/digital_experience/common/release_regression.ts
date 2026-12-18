/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { applicationConditions } from './application_esql';
import { cleanedValue } from './esql_values';
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  OTEL_TELEMETRY_LOGS_INDEX,
  OTEL_TRACES_INDEX,
} from './otel_data';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SERVICE_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from './otel_source_fields';
import { sessionRateEval } from './session_sampling';
import type { ReleaseRegressionAlertInput, ReleaseRegressionMetric } from './types/alerts';
import { RELEASE_REGRESSION_LOOKBACK } from './types/alerts';

export const RELEASE_REGRESSION_DEFAULTS = {
  threshold: 0.2,
  minSamples: 50,
  every: '15m',
  lookback: RELEASE_REGRESSION_LOOKBACK,
} as const;

export const releaseMetricLabel = (metric: ReleaseRegressionMetric): string =>
  metric === 'js_error_rate' ? 'JS errors per page load' : `p75 ${metric.toUpperCase()}`;

const dimensions = 'application, environment, app_version';
const recent = '@timestamp > TO_DATETIME(?_tend) - 24 hours';

// Only the first sighting needs historical documents, so it is the one branch that scans the whole
// lookback. It aggregates just the events the rule measures, a small share of what an application writes,
// and every version measured in the last 24h also has such an event in the lookback to be dated by.
// `sightings` counts those events: a version only counts as a release once it has as many events as the
// sample floor asks of sessions, so a stray build (a preview deploy, a local build) can neither become
// the newest release nor stand in as a predecessor. A dev build that sends that many events still counts.
// `sessions` counts the recorded sessions behind each value, not the sessions they stand for under
// sampling: a p75 over a handful of sampled sessions must not pass a floor of 50. For JS errors
// they are the sessions that sent an exception or a page load, as other events measure nothing.
const releaseStats = (metric: ReleaseRegressionMetric): string[] => {
  const merge = [
    `| STATS first_ms = TO_LONG(MIN(first_seen)), sightings = MAX(seen), session_count = MAX(sessions), metric_value = MAX(measured) BY ${dimensions}`,
    `| WHERE sightings >= ${RELEASE_REGRESSION_DEFAULTS.minSamples}`,
  ];
  const sessionId = `session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`;
  const firstSeen = (measured: string) =>
    `  (WHERE ${measured} | STATS first_seen = MIN(@timestamp), seen = COUNT(*) BY ${dimensions})`;
  if (metric !== 'js_error_rate') {
    const vital = `${SOURCE_EVENT_NAME_FIELD} == "${EVENT_WEB_VITAL}" AND TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})) == "${metric}"`;
    return [
      '| FORK',
      firstSeen(vital),
      `  (WHERE ${recent} AND ${vital}`,
      `   | EVAL ${sessionId}`,
      `   | STATS measured = PERCENTILE(TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD}), 75), sessions = COUNT_DISTINCT(session_id) BY ${dimensions})`,
      ...merge,
    ];
  }
  // The error and page load counts stand for the sessions that were not recorded, as they do on the Overview.
  const errorEvents = `(${SOURCE_EVENT_NAME_FIELD} == "${EVENT_EXCEPTION}" OR ${SOURCE_EVENT_NAME_FIELD} == "${EVENT_NAVIGATION_TIMING}")`;
  return [
    '| FORK',
    firstSeen(errorEvents),
    `  (WHERE ${recent} AND ${errorEvents}`,
    `   | EVAL ${sessionId}, ${sessionRateEval()}`,
    `   | STATS recorded = COUNT_DISTINCT(session_id), errors = COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == "${EVENT_EXCEPTION}", loads = COUNT(*) WHERE ${SOURCE_EVENT_NAME_FIELD} == "${EVENT_NAVIGATION_TIMING}" BY ${dimensions}, session_rate`,
    `   | STATS sessions = SUM(recorded), js_errors = ROUND(SUM(errors / session_rate)), page_loads = ROUND(SUM(loads / session_rate)) BY ${dimensions}`,
    '   | EVAL measured = CASE(page_loads > 0, js_errors / page_loads, null)',
    '  )',
    ...merge,
  ];
};

// TOP sorts complete rows so a missing measurement cannot shift the selected pair.
// Encode free text before packing it; only the timestamp and numeric-aware name determine order.
const releasePairs = [
  '| EVAL version_key = REPLACE(REPLACE(app_version, "([0-9]+)", "0000000000000000$1"), "0*([0-9]{16})", "$1")',
  '| EVAL release_row = CONCAT(TO_STRING(first_ms), ":", URL_ENCODE_COMPONENT(version_key), ":", URL_ENCODE_COMPONENT(app_version), ":", COALESCE(TO_STRING(session_count), "0"), ":", COALESCE(TO_STRING(metric_value), "-1"))',
  '| STATS releases = TOP(release_row, 200, "desc") BY application, environment',
  '| WHERE MV_COUNT(releases) >= 2',
  '| EVAL last_index = MV_COUNT(releases) - 1, newest = MV_FIRST(releases)',
  '| EVAL pair = MV_ZIP(MV_SLICE(releases, 0, last_index - 1), MV_SLICE(releases, 1, last_index), "|")',
  '| KEEP application, environment, newest, pair',
  '| MV_EXPAND pair',
  '| DISSECT pair "%{current_row}|%{previous_row}"',
  '| DISSECT current_row "%{started}:%{}:%{current_id}:%{current_count}:%{current_measure}"',
  '| DISSECT previous_row "%{}:%{}:%{previous_id}:%{previous_count}:%{previous_measure}"',
  '| EVAL current_version = URL_DECODE(current_id), previous_version = URL_DECODE(previous_id), current_sessions = TO_LONG(TO_DOUBLE(current_count)), previous_sessions = TO_LONG(TO_DOUBLE(previous_count)), current_value = TO_DOUBLE(current_measure), previous_value = TO_DOUBLE(previous_measure)',
  '| EVAL samples = LEAST(current_sessions, previous_sessions), retired = current_row != newest OR TO_DATETIME(TO_LONG(started)) <= TO_DATETIME(?_tend) - 24 hours',
];

export const releaseRegressionQuery = (
  input: ReleaseRegressionAlertInput,
  {
    threshold,
    version,
    environment,
    viewUrl,
  }: {
    threshold: number;
    version: string;
    environment: string;
    viewUrl: string;
  }
): string =>
  [
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${OTEL_TELEMETRY_LOGS_INDEX}, ${OTEL_TRACES_INDEX}`,
    `| WHERE ${applicationConditions(input).join(' AND ')} AND @timestamp > TO_DATETIME(?_tstart)`,
    `| EVAL application = ${SOURCE_SERVICE_NAME_FIELD}, environment = COALESCE(${environment}, ${escapeStringValue(ENVIRONMENT_NOT_DEFINED_VALUE)}), app_version = ${version}`,
    '| WHERE app_version IS NOT NULL',
    ...releaseStats(input.metric),
    ...releasePairs,
    // Retired pairs must remain present to resolve. Under-sampled active pairs must not recover.
    `| WHERE retired OR (samples >= ${RELEASE_REGRESSION_DEFAULTS.minSamples} AND previous_value > 0 AND current_value >= 0)`,
    `| EVAL value = CASE(NOT retired, ROUND((current_value - previous_value) / previous_value, 12), null), threshold = ${threshold}, release_metric = "${input.metric}"`,
    `| EVAL change_pct = ROUND(value * 100, 2), range_from = TO_STRING(TO_DATETIME(?_tend) - 24 hours), range_to = TO_STRING(?_tend), view_url = ${viewUrl}`,
    '| KEEP application, environment, current_version, previous_version, current_sessions, previous_sessions, current_value, previous_value, release_metric, samples, value, threshold, change_pct, range_from, range_to, view_url',
  ].join('\n');
