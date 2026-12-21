/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BasicPrettyPrinter, esql, type ComposerQuery } from '@elastic/esql';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { CORE_WEB_VITAL } from '../../../../common/core_web_vitals';
import { APP_VERSION_ESQL, MAX_SERIES_ROWS } from '../../../../common/esql_values';
import { toEsqlDuration } from '../../../../common/mobile/series';
import type { HistogramInterval } from '../../../../common/types/applications';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import { JS_ERROR_FIELDS, JS_ERROR_STACK_COLUMNS } from '../../../../common/js_error_fingerprint';
import {
  EVENT_NAVIGATION_TIMING,
  EVENT_WEB_VITAL,
  PAGE_VIEW_EVENTS,
} from '../../../../common/otel_data';
import {
  SOURCE_EVENT_NAME_FIELD,
  SOURCE_WEB_VITAL_NAME_FIELD,
  SOURCE_WEB_VITAL_VALUE_FIELD,
} from '../../../../common/otel_source_fields';
import {
  esqlFilterEvals,
  esqlDocumentConditions,
  esqlLogConditions,
  esqlPageViewCondition,
} from '../../../../common/overview_filters_esql';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { SESSION_RATE_COLUMN } from '../../../../common/session_sampling';
import { HTTP_REQUEST_CONDITIONS } from '../../../services/sessions/summary_queries';
import {
  errorDocuments,
  errorInputs,
  isException,
  withFingerprint,
} from '../../errors/otel/errors_query';
import { IS_JS_ERROR, kpisDocuments } from './kpis_query';

/** The column that holds a document's version. */
const VERSION_COLUMN = 'app_version';

/** The events a version's first sighting is looked up in. */
const FIRST_SEEN_EVENTS = [...PAGE_VIEW_EVENTS, EVENT_NAVIGATION_TIMING] as const;

/** The versions of one application that the first-seen query lists, the newest first seen. */
export const MAX_VERSIONS = 200;

/** The new error groups the comparison lists; one more tells that there are others. */
export const NEW_ERROR_GROUPS_ROWS = 10;

/**
 * The counts of one row of `versionCountsQuery`: of a version, or of the versions together,
 * for the documents of one session rate. A column that every document has null for is left out of
 * the response, so any can be missing.
 */
export interface VersionCountsRow {
  [VERSION_COLUMN]?: string;
  [SESSION_RATE_COLUMN]?: number;
  page_loads?: number;
  js_errors?: number;
  http_requests?: number;
  failed_http_requests?: number;
  sessions?: number;
  last_seen?: string;
}

/** The row of `versionVitalsQuery`: the 75th percentile of each vital, left out without a sample. */
export interface VersionVitalsRow {
  [VERSION_COLUMN]?: string;
  lcp?: number | null;
  inp?: number | null;
  cls?: number | null;
}

/** The row of `versionsFirstSeenQuery`. */
export interface VersionFirstSeenRow {
  [VERSION_COLUMN]: string;
  first_seen: string;
}

export interface NewErrorGroupRow {
  fingerprint: string;
  events: number;
  type?: string | null;
  message?: string | null;
}

const withUnmappedAsNull = (query: string): ComposerQuery =>
  esql(query).addSetCommand('unmapped_fields', 'nullify');

const versionEval = `${VERSION_COLUMN} = ${APP_VERSION_ESQL}`;

/** The documents that have a version, and are of `versions` when given. */
const versionConditions = (versions: readonly string[] | undefined): string => {
  const conditions = [`${VERSION_COLUMN} IS NOT NULL`];
  if (versions) {
    conditions.push(`${VERSION_COLUMN} IN (${versions.map(escapeStringValue).join(', ')})`);
  }
  return `| WHERE ${conditions.join(' AND ')}`;
};

/** `BY` the version unless the versions are pooled. */
const versionGrouping = (pooled: boolean): string => (pooled ? '' : `${VERSION_COLUMN}, `);

/** With a page filter, a session counts for the version where it viewed the page, as the KPI's do. */
const sessionsWhere = (filters: OverviewFilters): string => {
  const pageView = esqlPageViewCondition(filters);
  return pageView ? ` WHERE ${pageView}` : '';
};

/**
 * The counts of the application's documents per version and session rate, or of `versions`
 * together per session rate when `pooled`: the route adds them up with each standing for
 * `1 / rate` times as many (`extrapolatedCount`). Narrowed by the Overview's filters.
 */
export const versionCountsQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices,
  { versions, pooled = false }: { versions?: readonly string[]; pooled?: boolean } = {}
): ComposerQuery =>
  withUnmappedAsNull(
    [
      ...kpisDocuments(filters, indices),
      `| EVAL ${versionEval}`,
      versionConditions(versions),
      `| STATS page_loads = COUNT(*) WHERE is_page_load,
       js_errors = COUNT(*) WHERE ${IS_JS_ERROR},
       http_requests = COUNT(*) WHERE ${HTTP_REQUEST_CONDITIONS.http_request_count},
       failed_http_requests = COUNT(*) WHERE is_failed_request,
       sessions = COUNT_DISTINCT(session_id)${sessionsWhere(filters)},
       last_seen = MAX(@timestamp)
       BY ${versionGrouping(pooled)}${SESSION_RATE_COLUMN}`,
    ].join('\n')
  );

/**
 * The 75th percentile of each core web vital of the application's logs per version, or of
 * `versions` together when `pooled`. Percentiles of the recorded sessions are left as they are:
 * sampling whole sessions doesn't skew them. Narrowed by the Overview's filters, the page included.
 */
export const versionVitalsQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices,
  { versions, pooled = false }: { versions?: readonly string[]; pooled?: boolean } = {}
): ComposerQuery => {
  const filterEvals = esqlFilterEvals(filters);
  const conditions = [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)];
  const vitalOf = (vital: string) =>
    `PERCENTILE(vital_value, 75) WHERE vital == ${escapeStringValue(vital)}`;
  return withUnmappedAsNull(
    [
      `FROM ${indices.telemetryLogs}`,
      `| WHERE ${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_WEB_VITAL)}`,
      ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
      ...(conditions.length > 0 ? [`| WHERE ${conditions.join(' AND ')}`] : []),
      `| EVAL ${versionEval},
       vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})),
       vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})`,
      versionConditions(versions),
      `| WHERE vital_value IS NOT NULL`,
      `| STATS lcp = ${vitalOf(CORE_WEB_VITAL.lcp)},
       inp = ${vitalOf(CORE_WEB_VITAL.inp)},
       cls = ${vitalOf(CORE_WEB_VITAL.cls)}
       ${pooled ? '' : `BY ${VERSION_COLUMN}`}`,
    ].join('\n')
  );
};

/**
 * When each version was first seen, the newest first seen first. Not narrowed by the Overview's
 * filters, so a version's place in the order doesn't change with them.
 */
export const versionsFirstSeenQuery = (indices: DigitalExperienceIndices): ComposerQuery =>
  withUnmappedAsNull(
    [
      `FROM ${indices.telemetryLogs}`,
      // Page views and page loads only, which every session has: the lookback reads every document
      // of the application otherwise, and each Overview load runs it.
      `| WHERE ${SOURCE_EVENT_NAME_FIELD} IN (${FIRST_SEEN_EVENTS.map(escapeStringValue).join(', ')})`,
      `| EVAL ${versionEval}`,
      versionConditions(undefined),
      `| STATS first_seen = MIN(@timestamp) BY ${VERSION_COLUMN}`,
      `| SORT first_seen DESC, ${VERSION_COLUMN}`,
      `| LIMIT ${MAX_VERSIONS}`,
    ].join('\n')
  );

const [type, message] = [JS_ERROR_FIELDS.type, JS_ERROR_FIELDS.message].map(
  (field) => `\`${field}\``
);

/**
 * The JS error groups of `version` in `[rangeStart, ...)` that no version of `previousVersions`
 * has: the groups that the version brought. Grouped by the fingerprint of the Errors tab, so a
 * new build of the same bug is not a new group. One more than `NEW_ERROR_GROUPS_ROWS` tells that
 * there are others.
 *
 * Like the Errors tab, it counts per distinct stack first and fingerprints those, not every
 * error: the rules of the fingerprint are a chain of regular expressions, and the range holds far
 * fewer distinct stacks than errors, which matters over the 30 days the earlier versions are
 * looked up in.
 */
export const newErrorGroupsQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices,
  {
    version,
    previousVersions,
    rangeStart,
  }: { version: string; previousVersions: readonly string[]; rangeStart: number }
): ComposerQuery => {
  const inVersion = `${VERSION_COLUMN} == ${escapeStringValue(version)} AND @timestamp >= TO_DATETIME(${rangeStart})`;
  const inPrevious = `${VERSION_COLUMN} IN (${previousVersions.map(escapeStringValue).join(', ')})`;
  const { storedFingerprint, stackBody, noFramesMessage } = JS_ERROR_STACK_COLUMNS;
  const perStack = errorInputs(errorDocuments(filters, indices.logs, isException))
    .pipe(`EVAL ${versionEval}`)
    .pipe(`WHERE ${VERSION_COLUMN} IS NOT NULL`)
    .pipe(
      `STATS events = COUNT(*) WHERE ${inVersion},
          earlier = COUNT(*) WHERE ${previousVersions.length > 0 ? inPrevious : 'false'},
          last_seen = MAX(@timestamp) WHERE ${inVersion},
          message = LAST(${message}, @timestamp) WHERE ${inVersion}
          BY ${type}, ${storedFingerprint}, ${stackBody}, ${noFramesMessage}`
    );
  return withFingerprint(perStack)
    .pipe(
      `STATS events = SUM(events), earlier = SUM(earlier), last_seen = MAX(last_seen),
          type = LAST(${type}, last_seen), message = LAST(message, last_seen)
          BY fingerprint`
    )
    .pipe(`WHERE events > 0 AND earlier == 0`)
    .pipe(`SORT events DESC, fingerprint`)
    .pipe(`LIMIT ${NEW_ERROR_GROUPS_ROWS + 1}`);
};

/** A row of `versionLcpTrendQuery`. */
export interface VersionLcpTrendRow {
  bucket: string;
  [VERSION_COLUMN]: string;
  p75?: number | null;
}

/** A row of `versionErrorsTrendQuery`. */
export interface VersionErrorsTrendRow {
  bucket: string;
  [VERSION_COLUMN]: string;
  page_loads?: number;
  js_errors?: number;
}

const bucketBy = (interval: HistogramInterval): string =>
  `bucket = TBUCKET(${BasicPrettyPrinter.expression(toEsqlDuration(interval))})`;

/**
 * The 75th percentile of LCP of each of `versions` per bucket of `interval`. Narrowed by the
 * Overview's filters, as `versionVitalsQuery`.
 */
export const versionLcpTrendQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices,
  versions: readonly string[],
  interval: HistogramInterval
): ComposerQuery => {
  const filterEvals = esqlFilterEvals(filters);
  const conditions = [...esqlDocumentConditions(filters), ...esqlLogConditions(filters)];
  return withUnmappedAsNull(
    [
      `FROM ${indices.telemetryLogs}`,
      `| WHERE ${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_WEB_VITAL)}`,
      ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
      ...(conditions.length > 0 ? [`| WHERE ${conditions.join(' AND ')}`] : []),
      `| EVAL ${versionEval},
       vital = TO_LOWER(TO_STRING(${SOURCE_WEB_VITAL_NAME_FIELD})),
       vital_value = TO_DOUBLE(${SOURCE_WEB_VITAL_VALUE_FIELD})`,
      versionConditions(versions),
      `| WHERE vital == ${escapeStringValue(CORE_WEB_VITAL.lcp)} AND vital_value IS NOT NULL`,
      `| STATS p75 = PERCENTILE(vital_value, 75) BY ${bucketBy(interval)}, ${VERSION_COLUMN}`,
      `| SORT bucket`,
      `| LIMIT ${MAX_SERIES_ROWS}`,
    ].join('\n')
  );
};

/**
 * The page loads and JS errors of each of `versions` per bucket of `interval`, as recorded: their
 * ratio needs no scaling by the sessions' sampling rates. Narrowed by the Overview's filters.
 */
export const versionErrorsTrendQuery = (
  filters: OverviewFilters,
  indices: DigitalExperienceIndices,
  versions: readonly string[],
  interval: HistogramInterval
): ComposerQuery =>
  withUnmappedAsNull(
    [
      ...kpisDocuments(filters, indices),
      `| EVAL ${versionEval}`,
      versionConditions(versions),
      `| STATS page_loads = COUNT(*) WHERE is_page_load,
       js_errors = COUNT(*) WHERE ${IS_JS_ERROR}
       BY ${bucketBy(interval)}, ${VERSION_COLUMN}`,
      `| SORT bucket`,
      `| LIMIT ${MAX_SERIES_ROWS}`,
    ].join('\n')
  );
