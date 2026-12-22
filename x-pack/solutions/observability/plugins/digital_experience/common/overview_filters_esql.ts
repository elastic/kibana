/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Sha256 } from '@kbn/crypto-browser';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { escapeStringValue } from '@kbn/esql-utils';
import { partitionFilterValues } from './filter_values';
import { matchedFilterValues } from './page_url';
import {
  OVERVIEW_FILTER_NAMES,
  URL_FILTER_NAMES,
  isFreeTextFilter,
  type OverviewFilterName,
  type OverviewFilters,
} from './overview_filters';
import { cleanedValue } from './esql_values';
import { EVENT_NAVIGATION_TIMING } from './otel_data';
import {
  FIELD_VALUE_LABELS,
  FILTER_SOURCE_FIELDS,
  PAGE_PATH_FIELDS,
} from './overview_filter_fields';

// The ES|QL form of the Overview's filters (`overview_filters.ts`), which match the same
// documents: ES|QL can't read the runtime fields the searches coalesce the alternatives into.

/** The column an `EVAL` coalesces a filter's alternatives into, e.g. `filter_browser`. */
const filterColumnOf = (name: OverviewFilterName): string =>
  `filter_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;

/**
 * A URL as a page: without its query string (each `?` up to the next `#` or the end) and without
 * its fragment, unless that is a route (`#/`); empty or `null` as missing. The scripts of the
 * searches (`server/lib/otel/overview_filters.ts`) do the same.
 */
const pagePathValue = (field: string): string => {
  const url = `TRIM(TO_STRING(${field}))`;
  const withoutQuery = `REPLACE(${url}, ${escapeStringValue('\\?[^#]*')}, "")`;
  const path = `REPLACE(${withoutQuery}, ${escapeStringValue('^([^#]*)#(?!/).*$')}, "$1")`;
  return `CASE(${path} IN ("", "null"), null, ${path})`;
};

/** A field's value as the filter reads it: in other words when its values have labels. */
const labeledValue = (field: string): string => {
  if (PAGE_PATH_FIELDS.includes(field)) {
    return pagePathValue(field);
  }
  const labels = FIELD_VALUE_LABELS[field];
  if (!labels) {
    return cleanedValue(field);
  }
  const cases = Object.entries(labels).flatMap(([value, label]) => [
    `TO_STRING(${field}) == ${escapeStringValue(value)}`,
    escapeStringValue(label),
  ]);
  return `CASE(${cases.join(', ')}, null)`;
};

/** The first value of the filter's fields, like the runtime field of the searches. */
const filterValueOf = (name: OverviewFilterName): string => {
  const fields = FILTER_SOURCE_FIELDS[name];
  return fields.length > 1 ? filterColumnOf(name) : fields[0];
};

/** `value` as a `LIKE` pattern's literal text: `*`, `?` and `\` match themselves. */
const escapeLikePattern = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

/** Whether `column` contains `text`, whatever its case. */
const containsCondition = (column: string, text: string): string =>
  `TO_LOWER(${column}) LIKE ${escapeStringValue(`*${escapeLikePattern(text.toLowerCase())}*`)}`;

/** Any of `conditions`, as one condition. */
const anyOf = (conditions: string[]): string =>
  conditions.length === 1 ? conditions[0] : `(${conditions.join(' OR ')})`;

/**
 * The conditions of one filter: any included value and none of the excluded. A document without
 * the field has none of the excluded values, as the searches' `must_not` keeps it too.
 */
const filterConditions = (
  name: OverviewFilterName,
  filters: OverviewFilters,
  hashValues = false
): string[] => {
  const partitioned = partitionFilterValues(filters[name] ?? []);
  const include = matchedFilterValues(name, partitioned.include);
  const exclude = matchedFilterValues(name, partitioned.exclude);
  const column = filterValueOf(name);
  const matching = (values: string[]): string => {
    if (isFreeTextFilter(name)) {
      return anyOf(values.map((text) => containsCondition(column, text)));
    }
    if (hashValues) {
      const hashes = values.map((value) => new Sha256().update(value, 'utf8').digest('hex'));
      return `SHA256(${column}) IN (${hashes.map(escapeStringValue).join(', ')})`;
    }
    return `${column} IN (${values.map(escapeStringValue).join(', ')})`;
  };
  return [
    ...(include.length > 0 ? [matching(include)] : []),
    ...(exclude.length > 0 ? [`(${column} IS NULL OR NOT ${matching(exclude)})`] : []),
  ];
};

/**
 * The filters that narrow the logs only: the HTTP request spans carry the URL they request, not
 * the route of the page they were sent from.
 */
const LOG_FILTER_NAMES = ['pageUrl'] as const satisfies readonly OverviewFilterName[];

const isUrlFilter = (name: OverviewFilterName): boolean =>
  URL_FILTER_NAMES.some((url) => url === name);

const isLogFilter = (name: OverviewFilterName): boolean =>
  LOG_FILTER_NAMES.some((log) => log === name);

const isSelected = (name: OverviewFilterName, filters: OverviewFilters): boolean =>
  (filters[name] ?? []).length > 0;

/**
 * The `EVAL` expressions of the selected filters that read more than one field, e.g.
 * `filter_browser = COALESCE(...)`. Run it before the conditions read the columns.
 */
export const esqlFilterEvals = (filters: OverviewFilters): string[] =>
  OVERVIEW_FILTER_NAMES.filter(
    (name) => isSelected(name, filters) && FILTER_SOURCE_FIELDS[name].length > 1
  ).map(
    (name) =>
      `${filterColumnOf(name)} = COALESCE(${FILTER_SOURCE_FIELDS[name]
        .map(labeledValue)
        .join(', ')})`
  );

/**
 * The selected filters that narrow every document, spans included, as `WHERE` conditions; the page
 * and the URL text aside.
 */
export const esqlDocumentConditions = (filters: OverviewFilters): string[] =>
  OVERVIEW_FILTER_NAMES.filter((name) => !isUrlFilter(name) && !isLogFilter(name)).flatMap((name) =>
    filterConditions(name, filters)
  );

/** The selected page filter, which narrows the logs only, as `WHERE` conditions. */
export const esqlLogConditions = (
  filters: OverviewFilters,
  { hashPageUrls = false } = {}
): string[] => LOG_FILTER_NAMES.flatMap((name) => filterConditions(name, filters, hashPageUrls));

/** The selected filters on the URL text, which narrow the page loads only, as `WHERE` conditions. */
export const esqlPageLoadConditions = (filters: OverviewFilters): string[] =>
  URL_FILTER_NAMES.flatMap((name) => filterConditions(name, filters));

/**
 * The condition of the documents that tell a session viewed the page the page filters select, or
 * `undefined` without a page filter. A page route is on every log of the page, so any log left by
 * the route's filter (`esqlLogConditions`) is a view of it; the URL text is on the page loads
 * only, which are then the views. The HTTP request spans carry the URL they request, so a session
 * with nothing but spans, or with logs of other pages, is not one that viewed the page.
 */
export const esqlPageViewCondition = (filters: OverviewFilters): string | undefined => {
  const urlText = esqlPageLoadConditions(filters);
  if (urlText.length > 0) {
    return [`${OTEL_EVENT_NAME} == ${escapeStringValue(EVENT_NAVIGATION_TIMING)}`, ...urlText].join(
      ' AND '
    );
  }
  return esqlLogConditions(filters).length > 0 ? `${OTEL_EVENT_NAME} IS NOT NULL` : undefined;
};
