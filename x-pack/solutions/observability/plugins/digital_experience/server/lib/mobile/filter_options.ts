/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ComposerQuery } from '@elastic/esql';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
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
};

/** Compares releases by their numbers, the newest first: `1.10` before `1.9`. */
const newestReleaseFirst = (a: FacetBucket, b: FacetBucket): number =>
  b.key.localeCompare(a.key, undefined, { numeric: true });

/**
 * The options of filter `name` from its rows: the values it accepts, as an option longer than its
 * limit, or an OS version without a numeric major, couldn't be applied. Releases newest first.
 */
export const toFilterOptions = (name: MobileFilterName, rows: FilterOptionRow[]): FacetBucket[] => {
  const options = rows.flatMap(
    ({ [RESULT_COLUMNS.value]: key, [RESULT_COLUMNS.count]: count }): FacetBucket[] =>
      key &&
      key.length <= MOBILE_FILTER_MAX_LENGTHS[name] &&
      (name !== 'osVersion' || parseOsMajorVersion(key))
        ? [{ key, count: count ?? 0 }]
        : []
  );
  return name === 'release' ? options.sort(newestReleaseFirst) : options;
};

export interface GetMobileFilterOptionsParams {
  esClient: TracedElasticsearchClient;
  /** Prefixes the name of each filter's query. */
  operationName: string;
  /** The summaries the options are read from, anew for each query, as piping changes a query. */
  sourceOf: () => ComposerQuery;
  fields: MobileFilterFields;
  /** The aggregation each option counts, e.g. `COUNT(*)` for sessions. */
  count: string;
  filters?: MobileFilters;
  /** The summaries in scope with `filters` applied. */
  scopeOf: (filters: MobileFilters) => estypes.QueryDslQueryContainer;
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
}: GetMobileFilterOptionsParams): Promise<MobileFilterOptions> => {
  const options = await Promise.all(
    MOBILE_FILTER_NAMES.map(async (name) => {
      const rows = await runEsql<FilterOptionRow>(
        esClient,
        `${operationName}_${OPERATION_SUFFIXES[name]}`,
        mobileFilterOptionsQuery(sourceOf(), name, { fields, count }),
        scopeOf(omitMobileFilters(filters, [name]))
      );
      return [name, toFilterOptions(name, rows)] as const;
    })
  );
  return Object.fromEntries(options) as MobileFilterOptions;
};
