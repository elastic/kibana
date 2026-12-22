/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import {
  jsErrorStats,
  mobileAndroidCondition,
  mobileDocumentConditions,
  mobileEntityExpr,
  mobileFreezeCondition,
  mobileNormalizedSessionExpr,
  nativeCrashCondition,
} from '../../../common/alert_templates';
import {
  applicationConditions,
  type ApplicationQueryParams,
} from '../../../common/application_esql';
import { cleanedValue } from '../../../common/esql_values';
import type { DigitalExperienceIndices } from '../../../common/indices';
import {
  EVENT_EXCEPTION,
  EVENT_NAVIGATION,
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
} from '../../../common/otel_data';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_SESSION_ID_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../common/otel_source_fields';
import { vitalMeasurementConditions } from '../../../common/vitals_trend_esql';

const BUCKET_MINUTES = 15;
export const HISTORY_BUCKET_MS = BUCKET_MINUTES * 60 * 1000;
export const HISTORY_BUCKET_COUNT = (7 * 24 * 60) / BUCKET_MINUTES;

interface HistoryQueryParams extends ApplicationQueryParams {
  indices: DigitalExperienceIndices;
}

const bucketStats = (stats: string[]): string =>
  `| STATS ${stats.join(', ')} BY time = BUCKET(@timestamp, ${BUCKET_MINUTES} minutes)
| LIMIT ${HISTORY_BUCKET_COUNT}`;

export const browserHistoryQuery = ({ indices, ...app }: HistoryQueryParams): string => {
  const events = [EVENT_WEB_VITAL, EVENT_EXCEPTION, EVENT_NAVIGATION, EVENT_NAVIGATION_TIMING];
  const vitals = ['lcp', 'inp'] as const;
  return [
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${applicationConditions(app).join(' AND ')} AND ${SOURCE_EVENT_NAME_FIELD} IN (${events.map(escapeStringValue).join(', ')})`,
    ...vitals.map(
      (vital) => `| EVAL is_${vital} = ${vitalMeasurementConditions(vital).join(' AND ')}`
    ),
    bucketStats([
      ...vitals.flatMap((vital) => [
        `${vital} = PERCENTILE(TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD}), 75) WHERE is_${vital}`,
        `${vital}_samples = COUNT(*) WHERE is_${vital}`,
      ]),
      jsErrorStats(),
    ]),
  ].join('\n');
};

// Sessions include spans, while page views, exceptions and vitals only count logs.
export const trafficHistoryQuery = ({ indices, ...app }: HistoryQueryParams): string =>
  [
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.telemetryLogs}, ${indices.traces}`,
    `| WHERE ${applicationConditions(app).join(' AND ')}`,
    `| EVAL session_id = ${cleanedValue(SOURCE_SESSION_ID_FIELD)}`,
    bucketStats(['traffic = COUNT_DISTINCT(session_id)']),
  ].join('\n');

export const mobileHistoryQuery = ({ indices, ...app }: HistoryQueryParams): string =>
  [
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.traces}, ${indices.logs}`,
    `| WHERE ${mobileDocumentConditions(app).join(' AND ')}`,
    `| EVAL session_id = ${mobileNormalizedSessionExpr()}, entity_id = ${mobileEntityExpr()}`,
    `| EVAL is_android = ${mobileAndroidCondition()}, is_native_crash = ${nativeCrashCondition()}`,
    `| EVAL is_anr = ${mobileFreezeCondition('anr')}, is_hang = ${mobileFreezeCondition('hang')}`,
    bucketStats([
      'sessions = COUNT_DISTINCT(session_id)',
      'crashed_sessions = COUNT_DISTINCT(session_id) WHERE is_native_crash',
      'android_users = COUNT_DISTINCT(entity_id) WHERE is_android',
      'anr_users = COUNT_DISTINCT(entity_id) WHERE is_android AND is_anr',
      'ios_users = COUNT_DISTINCT(entity_id) WHERE NOT is_android',
      'hang_users = COUNT_DISTINCT(entity_id) WHERE NOT is_android AND is_hang',
    ]),
  ].join('\n');
