/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IUiSettingsClient } from '@kbn/core/public';
import { getEsQueryConfig, type DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { ISearchSource } from '@kbn/data-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/common';
import {
  buildCustomFilter,
  buildEsQuery,
  FilterStateStore,
  isOfAggregateQueryType,
  isOfQueryType,
  type AggregateQuery,
  type Filter,
  type Query,
} from '@kbn/es-query';
import { apiHasParentApi, type PublishesSavedObjectId } from '@kbn/presentation-publishing';
import { apiPublishesESQLVariables } from '@kbn/esql-types';
import type { SavedSearch } from '@kbn/saved-search-plugin/public';
import type { DiscoverAppLocatorParams } from '../../common';
import type { HasTimeRange, PublishesSavedSearch } from '../embeddable/types';
import { getSharingData } from './get_sharing_data';

interface CsvExportServices {
  uiSettings: IUiSettingsClient;
  data: DataPublicPluginStart;
}

const getFilters = (searchSource: ISearchSource): Filter[] => {
  const filter = searchSource.getField('filter');
  // A function can not be sent to the server, and could be recursive
  if (!filter || typeof filter === 'function') {
    return [];
  }
  return Array.isArray(filter) ? filter : [filter];
};

const isNonEmptyQuery = (query: Query | AggregateQuery | undefined): query is Query =>
  query !== undefined && isOfQueryType(query) && Boolean(query.query);

type CsvExportApi = PublishesSavedSearch & HasTimeRange & Partial<PublishesSavedObjectId>;

// ES|QL searches are described by their query, which is sent as it is, the same way as the Discover page does
const getEsqlLocatorParams = async (
  api: CsvExportApi,
  savedSearch: SavedSearch,
  services: CsvExportServices
): Promise<DiscoverAppLocatorParams> => {
  const { columns, getSearchSource } = await getSharingData(
    savedSearch.searchSource,
    savedSearch,
    services
  );
  const searchSourceFields = getSearchSource({
    addGlobalTimeFilter: !api.hasTimeRange(),
    absoluteTime: true,
  });
  const savedObjectId = api.savedObjectId$?.getValue();

  // Read dashboard-level ES|QL variables so the reporting server can bind named params
  const esqlVariables =
    apiHasParentApi(api) && apiPublishesESQLVariables(api.parentApi)
      ? api.parentApi.esqlVariables$.getValue()
      : undefined;

  return {
    ...(savedObjectId ? { savedSearchId: savedObjectId } : {}),
    query: searchSourceFields.query,
    filters: searchSourceFields.parent?.filter, // time range filter
    columns,
    ...(esqlVariables?.length ? { esqlVariables } : {}),
  };
};

const getClassicLocatorParams = (
  api: CsvExportApi,
  savedSearch: SavedSearch,
  { uiSettings, data }: CsvExportServices
): DiscoverAppLocatorParams => {
  const { searchSource } = savedSearch;
  const dataView: DataView | undefined = searchSource.getField('index');

  const parents: ISearchSource[] = [];
  for (let parent = searchSource.getParent(); parent; parent = parent.getParent()) {
    parents.push(parent);
  }

  // From the farthest parent to the search source, as they are merged
  const orderedParents = [...parents].reverse();
  const filters = [...orderedParents.flatMap(getFilters), ...getFilters(searchSource)];

  const ownQuery = searchSource.getField('query');
  const queries = [
    ...orderedParents.map((parent) => parent.getField('query')).filter(isNonEmptyQuery),
    ...(isNonEmptyQuery(ownQuery) ? [ownQuery] : []),
  ];

  // Only one query fits in the locator params: the one of the panel, or the closest parent. The rest of them are
  // sent as filters that have their DSL.
  const query = queries.at(-1);
  const queriesAsFilters = queries.slice(0, -1);

  if (dataView && queriesAsFilters.length > 0) {
    filters.push(
      ...queriesAsFilters.map((extraQuery) =>
        buildCustomFilter(
          dataView.id ?? '',
          buildEsQuery(dataView, extraQuery, [], getEsQueryConfig(uiSettings)),
          false,
          false,
          null,
          FilterStateStore.APP_STATE
        )
      )
    );
  }

  const { timefilter } = data.query.timefilter;

  return {
    ...(dataView?.isPersisted()
      ? { dataViewId: dataView.id }
      : { dataViewSpec: dataView?.toMinimalSpec() }),
    query,
    filters,
    // The time range of the panel is already in the filters of its parent, the one of the page is used otherwise
    ...(api.hasTimeRange() ? {} : { timeRange: timefilter.getAbsoluteTime() }),
    // An explicit empty array keeps the current state (no columns or sort) from being replaced by a saved one
    columns: savedSearch.columns ?? [],
    sort: savedSearch.sort ?? [],
  };
};

/**
 * Describes what a Discover panel shows as locator params, for csv_v2 to export it.
 *
 * - Classic: the saved search is not referenced, the params have all the state of the panel as it is on the
 *   dashboard (including a by-value panel, or changes that were not saved), the same way Discover sends the state
 *   of its tab. The filters and query of the parents of the search source (the dashboard, and the time range of
 *   the panel) are included.
 * - ES|QL: the query is sent as it is, with the dashboard ES|QL variables.
 */
export const getCsvExportLocatorParams = async (
  api: CsvExportApi,
  services: CsvExportServices
): Promise<DiscoverAppLocatorParams> => {
  const savedSearch = api.savedSearch$.getValue();

  return isOfAggregateQueryType(savedSearch.searchSource.getField('query'))
    ? getEsqlLocatorParams(api, savedSearch, services)
    : getClassicLocatorParams(api, savedSearch, services);
};
