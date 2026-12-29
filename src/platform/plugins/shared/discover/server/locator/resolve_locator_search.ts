/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Boom from '@hapi/boom';
import dateMath from '@kbn/datemath';
import type { ISearchSource, ISearchStartSearchSource } from '@kbn/data-plugin/common';
import type { DataView, DataViewSpec } from '@kbn/data-views-plugin/common';
import type { SavedSearch } from '@kbn/saved-search-plugin/common';
import { getSavedSearch } from '@kbn/saved-search-plugin/server';
import type { LocatorServicesDeps } from '.';
import type { DiscoverAppLocatorParams } from '../../common';
import { NEW_TAB_ID } from '../../common/constants';

export interface ResolvedLocatorSearch {
  /** The saved search referenced by the params, if any. */
  savedSearch: SavedSearch | undefined;
  /** The data view the search runs against. */
  dataView: DataView;
  /** A search source (copy) with the `index` field set to `dataView`. */
  searchSource: ISearchSource;
}

const isString = (value: unknown): value is string => typeof value === 'string';

const isNonEmptyString = (value: unknown): value is string => isString(value) && value.length > 0;

// An absolute date or date math (like `now-15m`). `roundUp` is how the end of a range is resolved.
const isDateOrDateMath = (value: unknown, roundUp = false): boolean =>
  isString(value) && dateMath.parse(value, { roundUp })?.isValid() === true;

const isObject = (item: unknown): boolean =>
  typeof item === 'object' && item !== null && !Array.isArray(item);

const isSortOrderPair = (item: unknown): boolean =>
  Array.isArray(item) &&
  item.length === 2 &&
  typeof item[0] === 'string' &&
  (item[1] === 'asc' || item[1] === 'desc');

/**
 * The locator params of a report job are not validated beyond being a record, so the fields
 * that are used to build the request are validated here. An invalid value fails the report: skipping
 * it would silently export more data than requested, for example without a time range filter.
 */
const validateParams = ({
  savedSearchId,
  dataViewId,
  dataViewSpec,
  columns,
  sort,
  timeRange,
  filters,
  tab,
}: DiscoverAppLocatorParams): void => {
  // The ids must be strings: `dataViewId` is used as the `index` of a search source, which takes an object as
  // the spec of an ad hoc data view. That is only meant to be done with `dataViewSpec`.
  if (savedSearchId !== undefined && !isNonEmptyString(savedSearchId)) {
    throw new Error('Invalid DiscoverAppLocatorParams: "savedSearchId" must be a non-empty string');
  }

  if (dataViewId !== undefined && !isNonEmptyString(dataViewId)) {
    throw new Error('Invalid DiscoverAppLocatorParams: "dataViewId" must be a non-empty string');
  }

  if (dataViewId !== undefined && dataViewSpec !== undefined) {
    throw new Error(
      'Invalid DiscoverAppLocatorParams: "dataViewId" and "dataViewSpec" can not be used together'
    );
  }

  // An id that is not a string would be read as no tab, and the first tab would be exported without an error.
  // A missing id, or an id that the saved search does not have, use the first tab.
  if (tab !== undefined && !(isObject(tab) && (tab.id === undefined || isString(tab.id)))) {
    throw new Error(
      'Invalid DiscoverAppLocatorParams: "tab" must be an object with an "id" string'
    );
  }

  if (columns !== undefined && !(Array.isArray(columns) && columns.every(isString))) {
    throw new Error('Invalid DiscoverAppLocatorParams: "columns" must be an array of strings');
  }

  // `timeRange` can be `null` here, because the params are not validated: `null?.from` is `undefined`,
  // which is not a valid date, so it fails with the same error.
  if (
    timeRange !== undefined &&
    !(isDateOrDateMath(timeRange?.from) && isDateOrDateMath(timeRange?.to, true))
  ) {
    throw new Error(
      'Invalid DiscoverAppLocatorParams: "timeRange" must have a valid "from" and "to", as a date or date math'
    );
  }

  // Filters can replace the ones of the saved search, so a malformed value must not be read as "no filters"
  if (filters !== undefined && !(Array.isArray(filters) && filters.every(isObject))) {
    throw new Error('Invalid DiscoverAppLocatorParams: "filters" must be an array of filters');
  }

  if (sort !== undefined && !(Array.isArray(sort) && sort.every(isSortOrderPair))) {
    throw new Error(
      'Invalid DiscoverAppLocatorParams: "sort" must be an array of [field, "asc" | "desc"] pairs'
    );
  }
};

/**
 * Creates the search sources with the requested data view (an id, or the spec of an ad hoc data view), instead
 * of the one that is referenced by the saved search. The latter would be loaded first, so a saved search whose
 * data view was deleted could not be exported with another data view.
 */
const withDataView = (
  searchSourceStart: ISearchStartSearchSource,
  index: string | DataViewSpec
): ISearchStartSearchSource => ({
  ...searchSourceStart,
  create: (fields) => searchSourceStart.create({ ...fields, index }),
});

/**
 * Resolves the saved search, data view and a base search source from DiscoverAppLocatorParams.
 *
 * - `savedSearchId`: the saved search provides the base search source and data view. It is the one of the tab
 *   `tab.id` of the Discover session, or of the first tab if the session does not have it (for example, a tab
 *   that has not been saved yet, for which the locator params have the full state of the search). A tab with an
 *   ES|QL query is rejected, because it needs the query in the locator params, unless the params have a data view
 *   (`dataViewId` or `dataViewSpec`): the saved tab is not used then, and the params are the state of the search.
 * - `dataViewId`: the data view is loaded by id. When combined with `savedSearchId`, it takes
 *   precedence over the saved search's data view. This is expected: Discover sends both when the data
 *   view of a saved session was changed in the UI. Columns that don't exist in it are still requested
 *   (`include_unmapped`).
 *
 * - `dataViewSpec`: an ad hoc data view, which is created in memory from its spec. It is used like `dataViewId`,
 *   but they can not be used together.
 *
 * @internal
 */
export const resolveLocatorSearch = async (
  services: LocatorServicesDeps,
  params: DiscoverAppLocatorParams
): Promise<ResolvedLocatorSearch> => {
  const { savedSearchId, dataViewId, dataViewSpec } = params;

  validateParams(params);
  if (!savedSearchId && !dataViewId && !dataViewSpec) {
    throw new Error(
      'DiscoverAppLocatorParams must contain a saved search reference (savedSearchId) or a data view reference (dataViewId or dataViewSpec)'
    );
  }

  try {
    const requestedDataView = dataViewId ?? dataViewSpec;
    const searchSourceStart = requestedDataView
      ? withDataView(services.searchSourceStart, requestedDataView)
      : services.searchSourceStart;

    // `new` is the id of a tab that has not been saved yet, even if a saved tab has that id
    const tabId = params.tab?.id === NEW_TAB_ID ? undefined : params.tab?.id;

    const loadedSavedSearch = savedSearchId
      ? await getSavedSearch(
          savedSearchId,
          { ...services, searchSourceStart },
          // the tab of the Discover session that is in the params, instead of the first one
          { tabId }
        )
      : undefined;

    // The ES|QL query of the tab is not read here, so exporting it as a search of a data view would export other
    // documents than the ones of its query. ES|QL searches are exported when the locator params have the query.
    //
    // A data view in the locator params means that the state of the search is in them, like in a Classic search
    // that has not been saved: for example, a saved ES|QL tab that was switched to Classic in Discover, or a new
    // Classic tab of a session whose first tab is an ES|QL one. The saved tab is not used then.
    const isSavedTabIgnored =
      loadedSavedSearch?.isTextBasedQuery && requestedDataView !== undefined;
    if (loadedSavedSearch?.isTextBasedQuery && !isSavedTabIgnored) {
      throw new Error(
        'The saved search is an ES|QL search, which can only be exported with its query in the locator params ("query")'
      );
    }
    const savedSearch = isSavedTabIgnored ? undefined : loadedSavedSearch;
    const searchSource = savedSearch
      ? savedSearch.searchSource.createCopy()
      : await searchSourceStart.create();

    const dataView = searchSource.getField('index');

    if (!dataView) {
      throw new Error(`Search Source is missing the "index" field`);
    }

    return { savedSearch, dataView, searchSource };
  } catch (error) {
    // Boom errors raised while the search is loaded (for example a saved object that is not found, or is
    // forbidden) are rethrown as they are, to keep their status code. Their message already names the object.
    if (Boom.isBoom(error)) {
      throw error;
    }

    const context = [
      savedSearchId && `savedSearchId: ${savedSearchId}`,
      dataViewId && `dataViewId: ${dataViewId}`,
      dataViewSpec && `ad hoc data view: ${dataViewSpec.title}`,
    ]
      .filter(Boolean)
      .join(', ');
    const reason = error instanceof Error ? error.message : String(error);

    throw new Error(
      `Failed to resolve the search from DiscoverAppLocatorParams (${context}): ${reason}`,
      { cause: error }
    );
  }
};
