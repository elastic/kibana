/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { Builder, esql, type ComposerQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { partitionFilterValues } from '../filter_values';
import { mobileDocuments } from './documents';
import { cleanedValueOf, isAnyOf, mobileColumn, nonEmpty } from './fields';
import {
  MOBILE_FILTER_NAMES,
  omitMobileFilters,
  parseOsMajorVersion,
  type MobileFilterName,
  type MobileFilters,
} from './mobile_filters';

/** The filters every mobile panel applies, besides the time range and the environment. */
export interface MobilePanelFilters {
  serviceName: string;
  /** The page's filters (see `mobile_filters.ts`); none when left out. */
  filters?: MobileFilters;
  /** Only the events on this screen (`app.screen.name`), for panels that read raw events. */
  screen?: string;
  /**
   * The tab's KQL query, as a query on the fields of the data it reads: the summaries', which the
   * summary scopes apply, or the request spans' on the Network tab.
   */
  kuery?: estypes.QueryDslQueryContainer;
}

/**
 * An OS name and the major of `version`, e.g. `iOS 18` for `18.1`, as the OS version filter reads
 * it; `NULL` without a name or version.
 */
export const osMajorVersion = (
  version: ESQLAstExpression = mobileColumn('osVersion')
): ESQLAstExpression =>
  esql.exp`CASE(
    ${version} IS NULL OR ${version} == "",
    NULL,
    CONCAT(${mobileColumn('osName')}, " ", MV_FIRST(SPLIT(${version}, ".")))
  )`;

/**
 * Whether a document's own `osMajorVersion` is one of `values`, on the indexed fields so Lucene
 * can filter it; `undefined` when a value has no numeric major, which `LIKE` could misread.
 */
export const hasOwnOsMajorVersion = (values: readonly string[]): ESQLAstExpression | undefined => {
  const versions = values.map(parseOsMajorVersion);
  if (versions.length === 0 || versions.some((version) => version === undefined)) {
    return undefined;
  }
  const osVersion = mobileColumn('osVersion');
  return versions
    .flatMap((version) => (version ? [version] : []))
    .map(
      ({ osName, major }) =>
        esql.exp`(${mobileColumn('osName')} == ${Builder.expression.literal.string(
          osName
        )} AND (${osVersion} == ${Builder.expression.literal.string(
          major
        )} OR ${osVersion} LIKE ${Builder.expression.literal.string(`${major}.*`)}))`
    )
    .reduce((any, version) => esql.exp`${any} OR ${version}`);
};

/** What each filter matches its values against: the documents' own fields. */
export type MobileFilterValues = Readonly<Record<MobileFilterName, () => ESQLAstExpression>>;

export const MOBILE_FILTER_VALUES: MobileFilterValues = {
  release: () => mobileColumn('serviceVersion'),
  os: () => mobileColumn('osName'),
  osVersion: () => osMajorVersion(),
  // The identifier, as the session summaries keep it: marketing names would split a device.
  device: () => cleanedValueOf(mobileColumn('deviceModelIdentifier')),
  network: () => mobileColumn('networkConnectionType'),
  country: () =>
    esql.exp`COALESCE(${nonEmpty(mobileColumn('countryIso'))}, ${nonEmpty(
      mobileColumn('resourceCountryIso')
    )}, ${nonEmpty(mobileColumn('otelCountryIso'))}, ${nonEmpty(
      mobileColumn('otelResourceCountryIso')
    )})`,
};

/**
 * `query` narrowed by `filters`: the documents with any included value of each filter, and none
 * of its excluded values. A document without the field has none of the excluded values, as the
 * Overview's filters keep it too. `values` says what each filter reads, e.g. the release that
 * crashed rather than the one that sent the crash.
 */
export const withMobileFilters = (
  query: ComposerQuery,
  filters: MobileFilters = {},
  values: MobileFilterValues = MOBILE_FILTER_VALUES
): ComposerQuery =>
  MOBILE_FILTER_NAMES.reduce((narrowed, name) => {
    const { include, exclude } = partitionFilterValues(filters[name] ?? []);
    const value = values[name]();
    const included =
      include.length > 0 ? narrowed.pipe`WHERE ${isAnyOf(value, include)}` : narrowed;
    return exclude.length > 0
      ? included.pipe`WHERE ${value} IS NULL OR NOT (${isAnyOf(value, exclude)})`
      : included;
  }, query);

/** The documents of a mobile panel, filtered; the time range and environment are applied apart. */
export const mobilePanelQuery = (
  { serviceName, filters, screen }: MobilePanelFilters,
  documents: ComposerQuery = mobileDocuments()
): ComposerQuery => {
  const service = documents.pipe`WHERE ${mobileColumn('serviceName')} == ${{
    service_name: serviceName,
  }}`;
  const onScreen = screen
    ? service.pipe`WHERE ${mobileColumn('screenName')} == ${{ screen_name: screen }}`
    : service;
  return withMobileFilters(onScreen, filters);
};

/** `filters` without the page filters `names`, e.g. for a picker that lists all of its values. */
export const withoutMobileFilters = (
  { serviceName, filters = {} }: MobilePanelFilters,
  names: readonly MobileFilterName[]
): MobilePanelFilters => ({ serviceName, filters: omitMobileFilters(filters, names) });

/**
 * The documents in `environment`, as the routes' `environmentFilter` keeps them: either
 * environment field, or "Not defined" for APM's sentinel or neither; all for all environments.
 */
export const withEnvironment = (
  query: ComposerQuery,
  environment: string | undefined
): ComposerQuery => {
  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return query;
  }
  const environmentColumn = mobileColumn('environment');
  const environmentNameColumn = mobileColumn('environmentName');
  if (environment === ENVIRONMENT_NOT_DEFINED_VALUE) {
    return query.pipe`WHERE ${environmentColumn} == ${ENVIRONMENT_NOT_DEFINED_VALUE}
      OR (${environmentColumn} IS NULL AND ${environmentNameColumn} IS NULL)`;
  }
  return query.pipe`WHERE ${environmentColumn} == ${environment}
    OR ${environmentNameColumn} == ${environment}`;
};
