/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import type { CoreWebVital } from './core_web_vitals';
import { applicationConditions, type ApplicationQueryParams } from './application_esql';
import { MAX_SERIES_ROWS, TIME_BUCKETS } from './esql_values';
import type { DigitalExperienceIndices } from './indices';
import { EVENT_WEB_VITAL } from './otel_data';
import {
  NULLIFY_UNMAPPED_FIELDS,
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from './otel_source_fields';
import type { OverviewFilters } from './overview_filters';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from './overview_filters_esql';

/** The columns of `vitalTrendQuery`'s rows. */
export const VITAL_TREND_COLUMNS = { time: 'time', p75: 'p75' } as const;

export interface VitalTrendQueryParams extends ApplicationQueryParams {
  filters?: OverviewFilters;
  /** A series per value of `expression`, as `column`, e.g. per app version; none without one. */
  breakdown?: { column: string; expression: string };
  /** The index expressions the query reads, remote clusters' included. */
  indices: DigitalExperienceIndices;
}

export const vitalMeasurementConditions = (vital: CoreWebVital): string[] => [
  `${SOURCE_EVENT_NAME_FIELD} == ${escapeStringValue(EVENT_WEB_VITAL)}`,
  // The SDK names the vitals in upper case, as the searches match it whatever its case.
  `TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})) == ${escapeStringValue(vital)}`,
  `TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD}) IS NOT NULL`,
];

/** The `WHERE` conditions that keep the events of one web vital of an application. */
export const vitalEventConditions = (
  vital: CoreWebVital,
  params: ApplicationQueryParams
): string[] => [...applicationConditions(params), ...vitalMeasurementConditions(vital)];

/**
 * The p75 of one web vital per bucket of the time range, for a Lens chart: Lens keeps the time
 * range and the KQL query, and fills `?_tstart` and `?_tend`. The Overview's filters narrow the
 * vitals, the page included (EDOT Browser adds the page's route to every log), but the URL text,
 * as the web vitals carry no URL.
 */
export const vitalTrendQuery = (
  vital: CoreWebVital,
  { serviceName, environment, filters = {}, indices, breakdown }: VitalTrendQueryParams
): string => {
  const conditions = vitalEventConditions(vital, { serviceName, environment });
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)];
  const { time, p75 } = VITAL_TREND_COLUMNS;

  return [
    // OTel attributes that some index doesn't map read as null instead of failing the query.
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.logs}`,
    `| WHERE ${conditions.join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    ...(breakdown
      ? [
          `| EVAL ${breakdown.column} = ${breakdown.expression}`,
          `| WHERE ${breakdown.column} IS NOT NULL`,
        ]
      : []),
    `| STATS ${p75} = PERCENTILE(TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD}), 75) BY ${time} = BUCKET(@timestamp, ${TIME_BUCKETS}, ?_tstart, ?_tend)${
      breakdown ? `, ${breakdown.column}` : ''
    }`,
    `| SORT ${time}`,
    ...(breakdown ? [`| LIMIT ${MAX_SERIES_ROWS}`] : []),
  ].join('\n');
};

/** Lens supplies the time range and the application's summary filters separately. */
export const vitalTrendSummariesQuery = (
  vital: CoreWebVital,
  indices: DigitalExperienceIndices
): string => {
  const { time, p75 } = VITAL_TREND_COLUMNS;
  return [
    `FROM ${indices.browserSessions}`,
    `| WHERE start_time >= TO_DATETIME(?_tstart) AND start_time <= TO_DATETIME(?_tend)`,
    `| STATS ${p75} = PERCENTILE(web_vital_histograms.${vital}::tdigest, 75) BY ${time} = BUCKET(start_time, ${TIME_BUCKETS}, ?_tstart, ?_tend)`,
    `| WHERE ${p75} IS NOT NULL`,
    `| SORT ${time}`,
  ].join('\n');
};
