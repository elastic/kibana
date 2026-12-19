/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Filter } from '@kbn/es-query';
import type { FilterManager, QueryStringContract } from '@kbn/data-plugin/public';

interface ApplyJobQueryOptions {
  queryString: Pick<QueryStringContract, 'setQuery' | 'getDefaultQuery'>;
  filterManager: Pick<FilterManager, 'addFilters' | 'getFilters' | 'removeFilter'>;
  /** The query of the job's datafeed as filters, which are none when it doesn't filter the data */
  filters: Filter[];
  /** Discover's data view, which there isn't for an ES|QL query */
  dataViewId: string | undefined;
  /** The jobs whose queries were applied before, whose filters are removed */
  replacedJobIds?: readonly string[];
}

/** Whether there is anything to apply: an ES|QL query isn't cleared, so there is only the filter to add. */
export const canApplyJobQuery = (filters: Filter[], dataViewId: string | undefined): boolean =>
  dataViewId !== undefined || filters.length > 0;

/**
 * Makes Discover show the data the job analyzes: Discover's query is cleared, unless it is an ES|QL
 * query, and the job's query is added as a filter labelled with the job.
 */
export const applyJobQuery = ({
  queryString,
  filterManager,
  filters,
  dataViewId,
  replacedJobIds = [],
}: ApplyJobQueryOptions): void => {
  removeJobQueries(filterManager, replacedJobIds);
  if (dataViewId !== undefined) {
    queryString.setQuery(queryString.getDefaultQuery());
  }
  if (filters.length > 0) {
    filterManager.addFilters(filters);
  }
};

/** Removes the filters which applied the jobs' queries, which are labelled with the jobs. */
export const removeJobQueries = (
  filterManager: Pick<FilterManager, 'getFilters' | 'removeFilter'>,
  jobIds: readonly string[]
): void => {
  if (jobIds.length === 0) return;
  filterManager
    .getFilters()
    .filter(
      ({ meta }) => meta.type === 'custom' && meta.alias != null && jobIds.includes(meta.alias)
    )
    .forEach((filter) => filterManager.removeFilter(filter));
};
