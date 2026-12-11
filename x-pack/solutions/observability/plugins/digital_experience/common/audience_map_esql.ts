/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreWebVital } from './core_web_vitals';
import { cleanedValue } from './esql_values';
import { NULLIFY_UNMAPPED_FIELDS, SOURCE_WEB_VITAL_VALUE_FIELD } from './otel_source_fields';
import {
  esqlDocumentConditions,
  esqlFilterEvals,
  esqlLogConditions,
} from './overview_filters_esql';
import { FILTER_SOURCE_FIELDS } from './overview_filter_fields';
import type { DigitalExperienceIndices } from './indices';
import { vitalEventConditions, type VitalTrendQueryParams } from './vitals_trend_esql';

/** The columns of `audienceMapQuery`'s rows: the country's ISO 3166-1 alpha-2 code and the vital's p75. */
export const AUDIENCE_MAP_COLUMNS = { country: 'country', p75: 'p75' } as const;

/**
 * The p75 of one web vital per country, for a Lens region map: Lens keeps the time range and the
 * KQL query. The country is the first of the fields the Country filter reads, and a vital without
 * one is left out. The Overview's filters narrow the vitals as they do the trend (`vitalTrendQuery`).
 */
export const audienceMapQuery = (
  vital: CoreWebVital,
  { serviceName, environment, filters = {}, indices }: VitalTrendQueryParams
): string => {
  const { country, p75 } = AUDIENCE_MAP_COLUMNS;
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)];
  const countryValue = `COALESCE(${FILTER_SOURCE_FIELDS.country.map(cleanedValue).join(', ')})`;

  return [
    // OTel attributes that some index doesn't map read as null instead of failing the query.
    NULLIFY_UNMAPPED_FIELDS,
    `FROM ${indices.logs}`,
    `| WHERE ${vitalEventConditions(vital, { serviceName, environment }).join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
    `| EVAL ${country} = ${countryValue}`,
    `| WHERE ${country} IS NOT NULL`,
    `| STATS ${p75} = PERCENTILE(TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD}), 75) BY ${country}`,
    `| SORT ${p75} DESC`,
  ].join('\n');
};

/**
 * The p75 of one web vital per country over the session summaries, for the same region map: the
 * percentile merges the sessions' histograms of the vital, cast to `tdigest` for ES|QL's
 * `PERCENTILE`. The summaries have no time field, so the query keeps the sessions that overlap the
 * range Lens fills in (`?_tstart`, `?_tend`), and the map's filter (the usage's `summariesQuery`)
 * the application, environment and filters.
 */
export const audienceMapSummariesQuery = (
  vital: CoreWebVital,
  indices: DigitalExperienceIndices
): string => {
  const { country, p75 } = AUDIENCE_MAP_COLUMNS;
  return [
    `FROM ${indices.browserSessions}`,
    // The sessions that overlap the range Lens fills in, so the map follows any time picker.
    `| WHERE start_time <= TO_DATETIME(?_tend) AND end_time >= TO_DATETIME(?_tstart)`,
    `| WHERE geo.country_iso IS NOT NULL`,
    `| STATS ${p75} = PERCENTILE(web_vital_histograms.${vital}::tdigest, 75) BY ${country} = geo.country_iso`,
    `| WHERE ${p75} IS NOT NULL`,
    `| SORT ${p75} DESC`,
  ].join('\n');
};
