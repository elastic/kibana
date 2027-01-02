/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ComposerQuery } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { codePointLength } from '../../../common/filter_lengths';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import {
  MOBILE_FILTER_MAX_LENGTHS,
  MOBILE_FILTER_NAMES,
  omitMobileFilters,
  parseOsMajorVersion,
  type MobileFilterName,
  type MobileFilters,
} from '../../../common/mobile/mobile_filters';
import type { FacetBucket } from '../../../common/sessions';
import type { MobileFilterOptions } from '../../../common/types/mobile';
import { runEsql } from '../esql';
import { mobileFilterOptionsQuery, type MobileFilterFields } from './summary_queries';

/** The row of `mobileFilterOptionsQuery`. */
export interface FilterOptionRow {
  [RESULT_COLUMNS.value]: string | null;
  [RESULT_COLUMNS.count]: number | null;
}

/** The name of each filter's options query, as it shows in the traces. */
const OPERATION_SUFFIXES: Readonly<Record<MobileFilterName, string>> = {
  release: 'releases',
  os: 'os_names',
  osVersion: 'os_versions',
  device: 'device_models',
  network: 'network_types',
  country: 'countries',
  screen: 'screens',
};

/**
 * The options of filter `name` from its rows, in their order: the values it accepts, as an option
 * longer than its limit, or an OS version without a numeric major, couldn't be applied.
 */
export const toFilterOptions = (name: MobileFilterName, rows: FilterOptionRow[]): FacetBucket[] =>
  rows.flatMap(({ [RESULT_COLUMNS.value]: key, [RESULT_COLUMNS.count]: count }): FacetBucket[] =>
    key &&
    codePointLength(key) <= MOBILE_FILTER_MAX_LENGTHS[name] &&
    (name !== 'osVersion' || parseOsMajorVersion(key))
      ? [{ key, count: count ?? 0 }]
      : []
  );

export interface GetMobileFilterOptionsParams {
  esClient: TracedElasticsearchClient;
  /** Prefixes the name of each filter's query. */
  operationName: string;
  /**
   * What the options are read from, anew for each query, as piping changes a query; given the
   * filters besides the option's own, for a source that applies them itself.
   */
  sourceOf: (filters: MobileFilters) => ComposerQuery;
  fields: MobileFilterFields;
  /** The aggregation each option counts, e.g. `COUNT(*)` for sessions. */
  count: string;
  filters?: MobileFilters;
  /** The documents of the source in scope, with `filters` applied unless the source applies them. */
  scopeOf: (filters: MobileFilters) => estypes.QueryDslQueryContainer;
  /** The time zone the source's dates are read in, e.g. by a `KQL()` query; UTC unless set. */
  timeZone?: string;
}

/**
 * The options of every mobile filter, one query each: narrowed by the other filters but not by its
 * own, so its other values stay selectable.
 */
export const getMobileFilterOptions = async ({
  esClient,
  operationName,
  sourceOf,
  fields,
  count,
  filters = {},
  scopeOf,
  timeZone,
}: GetMobileFilterOptionsParams): Promise<MobileFilterOptions> => {
  const options = await Promise.all(
    MOBILE_FILTER_NAMES.map(async (name) => {
      const otherFilters = omitMobileFilters(filters, [name]);
      const rows = await runEsql<FilterOptionRow>(
        esClient,
        `${operationName}_${OPERATION_SUFFIXES[name]}`,
        mobileFilterOptionsQuery(sourceOf(otherFilters), name, { fields, count }),
        scopeOf(otherFilters),
        timeZone
      );
      return [name, toFilterOptions(name, rows)] as const;
    })
  );
  return Object.fromEntries(options) as MobileFilterOptions;
};
