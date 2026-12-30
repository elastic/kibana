/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { omit, pick } from 'lodash';
import deepEqual from 'react-fast-compare';
import type { Observable } from 'rxjs';
import { BehaviorSubject, combineLatest, map, skip, Subject } from 'rxjs';
import { AS_CODE_DATA_VIEW_SPEC_TYPE } from '@kbn/as-code-data-views-schema';
import type { Adapters } from '@kbn/inspector-plugin/common';
import type { ISearchSource, SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type {
  PublishesWritableUnifiedSearch,
  PublishesWritableDataSources,
  ProjectRoutingOverrides,
  PublishesEsql,
  PublishesProjectRoutingOverrides,
} from '@kbn/presentation-publishing';
import type { DiscoverGridSettings, SavedSearch } from '@kbn/saved-search-plugin/common';
import type { SortOrder, VIEW_MODE } from '@kbn/saved-search-plugin/public';
import type {
  DataGridDensity,
  JsonModeSettings,
  DocumentsDisplayMode,
} from '@kbn/unified-data-table';
import type { IDslPagination } from '@kbn/search-types';

import {
  isOfAggregateQueryType,
  type AggregateQuery,
  type Filter,
  type Query,
} from '@kbn/es-query';
import { getProjectRoutingFromEsqlQuery } from '@kbn/esql-utils';
import type { PublishesWritableTimeRange } from '@kbn/presentation-publishing/interfaces/fetch/publishes_unified_search';
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { unregisterFromDataViewsCache, type EsqlSource } from '@kbn/data-source';
import type { DiscoverServices } from '../build_services';
import { resolveEsqlSource } from '../application/main/data_fetching/resolve_esql_source';
import { EDITABLE_SAVED_SEARCH_KEYS } from '../../common/embeddable/constants';
import type {
  PublishesWritableSavedSearch,
  SearchEmbeddablePanelTab,
  SearchEmbeddableStateManager,
  SearchEmbeddableTableState,
} from './types';
import {
  toStoredQueryAndFilters,
  toStoredTableState,
  type StoredTableSettings,
} from '../../common/session/search_and_table_mapping';
import {
  toTabInitState,
  withDataView,
  withFilters,
  withQuery,
  withTableSettings,
} from './utils/panel_tab';

type TableStateKey = keyof SearchEmbeddableTableState;
type TableSubjects = {
  [Key in TableStateKey]: BehaviorSubject<SearchEmbeddableTableState[Key]>;
};

const tableStateKeys = [...EDITABLE_SAVED_SEARCH_KEYS, 'viewMode'] as const;

const initializeSearchSource = async (
  discoverServices: DiscoverServices,
  serializedSearchSource?: SerializedSearchSourceFields,
  previousSourceId?: string
) => {
  let searchSource: ISearchSource;
  let parentSearchSource: ISearchSource;
  let missingDataViewError: SavedObjectNotFound | undefined;
  // The ES|QL data view is resolved from the query below; hydrating the saved one would only
  // cost a field caps request and cache a DataView under the id the ES|QL shim uses.
  const searchSourceFields = isOfAggregateQueryType(serializedSearchSource?.query)
    ? omit(serializedSearchSource, 'index')
    : serializedSearchSource;

  try {
    [searchSource, parentSearchSource] = await Promise.all([
      discoverServices.data.search.searchSource.create(searchSourceFields),
      discoverServices.data.search.searchSource.create(),
    ]);
  } catch (error) {
    if (error instanceof SavedObjectNotFound) {
      missingDataViewError = error;
      [searchSource, parentSearchSource] = await Promise.all([
        discoverServices.data.search.searchSource.create(),
        discoverServices.data.search.searchSource.create(),
      ]);
    } else {
      throw error;
    }
  }

  searchSource.setParent(parentSearchSource);

  const query = searchSource.getField('query');
  const dataView = searchSource.getField('index');

  if (isOfAggregateQueryType(query)) {
    const { esqlSource, dataView: esqlDataView } = await resolveEsqlSource({
      esql: query.esql,
      services: discoverServices,
      previousSourceId,
    });
    searchSource.setField('index', esqlDataView);
    return { searchSource, dataView: esqlDataView, esqlSource, missingDataViewError };
  }

  if (previousSourceId) {
    discoverServices.dataSourceService.unregisterEsqlSource(previousSourceId);
    unregisterFromDataViewsCache(previousSourceId);
  }

  return { searchSource, dataView, esqlSource: undefined, missingDataViewError };
};

// A by-value tab has no inline ID. Keep the one assigned on load so filters can reference it.
const withGeneratedDataViewId = (
  panelTab: SearchEmbeddablePanelTab,
  dataView: DataView | undefined
): SearchEmbeddablePanelTab => {
  const { tab, inlineDataViewId } = panelTab;
  const generatedId = dataView?.id;

  if (tab?.data_source.type === AS_CODE_DATA_VIEW_SPEC_TYPE && !inlineDataViewId && generatedId) {
    return { ...panelTab, inlineDataViewId: generatedId };
  }

  return panelTab;
};

const getProjectRoutingOverrides = (query: Query | AggregateQuery | undefined) => {
  if (isOfAggregateQueryType(query)) {
    const value = getProjectRoutingFromEsqlQuery(query.esql);
    return value ? [{ value }] : undefined;
  }
};

export const initializeSearchEmbeddableApi = async ({
  initialTab,
  dataLoading$,
  discoverServices,
}: {
  initialTab: SearchEmbeddablePanelTab;
  dataLoading$: BehaviorSubject<boolean | undefined>;
  discoverServices: DiscoverServices;
}): Promise<{
  api: PublishesWritableSavedSearch &
    PublishesWritableDataSources<DataView> &
    Omit<PublishesWritableUnifiedSearch, keyof PublishesWritableTimeRange> &
    PublishesProjectRoutingOverrides &
    PublishesEsql;
  internalApi: {
    setApproximationApplied: (approximationApplied?: boolean) => void;
  };
  /** Set when the data view of the tab the panel shows no longer exists */
  missingDataViewError$: BehaviorSubject<SavedObjectNotFound | undefined>;
  stateManager: SearchEmbeddableStateManager;
  anyStateChange$: Observable<void>;
  cleanup: () => void;
  getTab: () => SearchEmbeddablePanelTab;
  updateTableSettings: (tableSettings: StoredTableSettings) => void;
  reinitializeState: (panelTab: SearchEmbeddablePanelTab) => Promise<void>;
  esqlSource$: BehaviorSubject<EsqlSource | undefined>;
}> => {
  const initialState = toTabInitState(initialTab);

  /** We **must** have a search source, so start by initializing it  */
  const { searchSource, dataView, esqlSource, missingDataViewError } = await initializeSearchSource(
    discoverServices,
    initialState.serializedSearchSource
  );
  /** The tab the panel shows, which the subjects below publish */
  let panelTab = withGeneratedDataViewId(initialTab, dataView);
  const searchSource$ = new BehaviorSubject<ISearchSource>(searchSource);
  const missingDataViewError$ = new BehaviorSubject<SavedObjectNotFound | undefined>(
    missingDataViewError
  );
  const dataSources$ = new BehaviorSubject<DataView[] | undefined>(
    dataView ? [dataView] : undefined
  );
  const esqlSource$ = new BehaviorSubject<EsqlSource | undefined>(esqlSource);

  /** This is the state that can be initialized from the saved initial state */
  const columns$ = new BehaviorSubject<string[] | undefined>(initialState.columns);
  const grid$ = new BehaviorSubject<DiscoverGridSettings | undefined>(initialState.grid);
  const headerRowHeight$ = new BehaviorSubject<number | undefined>(initialState.headerRowHeight);
  const rowHeight$ = new BehaviorSubject<number | undefined>(initialState.rowHeight);
  const rowsPerPage$ = new BehaviorSubject<number | undefined>(initialState.rowsPerPage);
  const sampleSize$ = new BehaviorSubject<number | undefined>(initialState.sampleSize);
  const density$ = new BehaviorSubject<DataGridDensity | undefined>(initialState.density);
  const documentsDisplayMode$ = new BehaviorSubject<DocumentsDisplayMode | undefined>(
    initialState.documentsDisplayMode
  );
  const jsonModeSettings$ = new BehaviorSubject<JsonModeSettings | undefined>(
    initialState.jsonModeSettings
  );
  const sort$ = new BehaviorSubject<SortOrder[] | undefined>(initialState.sort);
  const savedSearchViewMode$ = new BehaviorSubject<VIEW_MODE | undefined>(initialState.viewMode);

  // Loading a tab or editing its query or filters updates the values published through the API.
  const filters$ = new BehaviorSubject<Filter[] | undefined>(
    searchSource.getField('filter') as Filter[]
  );
  const query$ = new BehaviorSubject<Query | AggregateQuery | undefined>(
    searchSource.getField('query')
  );

  const initialQuery = searchSource.getField('query');
  const projectRoutingOverrides$ = new BehaviorSubject<ProjectRoutingOverrides>(
    getProjectRoutingOverrides(initialQuery)
  );
  const esql$ = new BehaviorSubject<AggregateQuery[]>(
    isOfAggregateQueryType(initialQuery) ? [initialQuery] : []
  );
  const approximationApplied$ = new BehaviorSubject<boolean | undefined>(undefined);

  const canEditUnifiedSearch = () => false;

  /** This is the state that has to be fetched */
  const rows$ = new BehaviorSubject<DataTableRecord[]>([]);
  const resultDataSource$ = new BehaviorSubject<EsqlSource | undefined>(undefined);
  const totalHitCount$ = new BehaviorSubject<number | undefined>(undefined);
  const inspectorAdapters$ = new BehaviorSubject<Adapters>({});
  const pagination$ = new BehaviorSubject<IDslPagination | undefined>(undefined);
  const isLoadingMore$ = new BehaviorSubject<boolean>(false);

  /**
   * The state manager is used to modify the state of the saved search - this should never be
   * treated as the source of truth
   */
  const stateManager: SearchEmbeddableStateManager = {
    columns: columns$,
    resultDataSource: resultDataSource$,
    grid: grid$,
    headerRowHeight: headerRowHeight$,
    rows: rows$,
    rowHeight: rowHeight$,
    rowsPerPage: rowsPerPage$,
    sampleSize: sampleSize$,
    sort: sort$,
    totalHitCount: totalHitCount$,
    viewMode: savedSearchViewMode$,
    density: density$,
    documentsDisplayMode: documentsDisplayMode$,
    jsonModeSettings: jsonModeSettings$,
    inspectorAdapters: inspectorAdapters$,
    pagination: pagination$,
    isLoadingMore: isLoadingMore$,
  };

  // Consumers that need a live SavedSearch get one derived from the tab and its SearchSource.
  const savedSearch$ = new BehaviorSubject<SavedSearch>({
    ...pick(initialState, tableStateKeys),
    searchSource,
    tabTypeState: initialState.tabTypeState,
    managed: false,
  });

  // Watch the table settings and the tab's view mode.
  const tableSubjects: TableSubjects = pick(stateManager, tableStateKeys);
  const tableState$: Observable<SearchEmbeddableTableState> = combineLatest(tableSubjects);

  /** Fires when a change made on the panel updates its tab, but not when a tab is loaded */
  const tabChange$ = new Subject<void>();

  const setPanelTab = (nextPanelTab: SearchEmbeddablePanelTab) => {
    panelTab = nextPanelTab;
    tabChange$.next();
  };

  const publish = <Value,>(subject: BehaviorSubject<Value>, value: Value) => {
    if (!deepEqual(subject.getValue(), value)) {
      subject.next(value);
    }
  };

  const publishTableState = (state: SearchEmbeddableTableState) => {
    tableStateKeys.forEach(<Key extends TableStateKey>(key: Key) => {
      publish<SearchEmbeddableTableState[Key]>(tableSubjects[key], state[key]);
    });
  };

  const updateTableSettings = (tableSettings: StoredTableSettings) => {
    const { tab } = panelTab;

    // Without a tab, the panel shows a prompt instead of a table
    if (!tab) {
      return;
    }

    const nextTab = withTableSettings(tab, tableSettings);

    setPanelTab({ ...panelTab, tab: nextTab });
    const tableState = toStoredTableState(nextTab);
    publishTableState(tableState);
  };

  /** Saves the new tab, then reads the search query and filters back from it. */
  const updateSearch = (nextPanelTab: SearchEmbeddablePanelTab, nextDataViews?: DataView[]) => {
    const { tab } = nextPanelTab;

    // If the tab didn't accept the change, leave the search alone too.
    if (nextPanelTab === panelTab || !tab) {
      return;
    }

    const { query, filter } = toStoredQueryAndFilters(tab);
    // Other apps set fields on this SearchSource, so keep using the same object.
    const currentSearchSource = searchSource$.getValue();

    currentSearchSource.setField('query', query);
    currentSearchSource.setField('filter', filter);
    setPanelTab(nextPanelTab);
    publish(query$, query);
    publish(filters$, filter);

    // The tab only describes the Data View, so the search needs the loaded one.
    if (nextDataViews) {
      currentSearchSource.setField('index', nextDataViews[0]);
      dataSources$.next(nextDataViews);
    }

    searchSource$.next(currentSearchSource);
  };

  const setDataSources = (nextDataViews: DataView[]) => {
    const [nextDataView] = nextDataViews;
    const nextPanelTab = withDataView(panelTab, nextDataView);
    updateSearch(nextPanelTab, nextDataViews);
  };

  const setFilters = (filters: Filter[] | undefined) => {
    const nextPanelTab = withFilters(panelTab, filters);
    updateSearch(nextPanelTab);
  };

  const setQuery = (query: Query | undefined) => {
    const nextPanelTab = withQuery(panelTab, query);
    updateSearch(nextPanelTab);
  };

  const setColumns = (columns: string[] | undefined) => {
    updateTableSettings({ columns });
  };

  const reinitializeState = async (nextPanelTab: SearchEmbeddablePanelTab) => {
    const state = toTabInitState(nextPanelTab);

    // Trigger dataLoading$ and clear rows$ to show the initial loading state
    dataLoading$.next(true);
    rows$.next([]);
    resultDataSource$.next(undefined);

    const previousSourceId = esqlSource$.getValue()?.id;
    const {
      searchSource: newSearchSource,
      dataView: newDataView,
      esqlSource: newEsqlSource,
      missingDataViewError: newMissingDataViewError,
    } = await initializeSearchSource(
      discoverServices,
      state.serializedSearchSource,
      previousSourceId
    );

    // A tab the panel cannot load leaves the tab it shows unchanged
    panelTab = withGeneratedDataViewId(nextPanelTab, newDataView);

    // Ensure all state updates happen synchronously to prevent multiple reloads
    savedSearch$.next({ ...savedSearch$.getValue(), tabTypeState: state.tabTypeState });
    searchSource$.next(newSearchSource);

    dataSources$.next(newDataView ? [newDataView] : undefined);
    esqlSource$.next(newEsqlSource);
    missingDataViewError$.next(newMissingDataViewError);

    const newQuery = newSearchSource.getField('query');
    const newFilters = newSearchSource.getField('filter') as Filter[] | undefined;

    query$.next(newQuery);
    filters$.next(newFilters);
    publishTableState(state);
  };

  /** Keep the saved search in sync with any state changes */
  const syncSavedSearch = combineLatest([tableState$, searchSource$])
    .pipe(
      skip(1),
      map(([newState, newSearchSource]) => ({
        ...savedSearch$.getValue(),
        ...newState,
        searchSource: newSearchSource,
      }))
    )
    .subscribe((newSavedSearch) => {
      savedSearch$.next(newSavedSearch);
    });

  /** Keep projectRoutingOverrides$ and esql$ in sync with query$ changes */
  const syncProjectRoutingOverrides = query$.subscribe((query) => {
    const currentOverrides = projectRoutingOverrides$.getValue();
    const nextOverrides = getProjectRoutingOverrides(query);

    if (!deepEqual(currentOverrides, nextOverrides)) {
      projectRoutingOverrides$.next(nextOverrides);
    }

    const nextEsql = isOfAggregateQueryType(query) ? [query] : [];
    if (!deepEqual(esql$.getValue(), nextEsql)) {
      esql$.next(nextEsql);
      if (nextEsql.length === 0) approximationApplied$.next(undefined);
    }
  });

  const setApproximationApplied = (value: boolean | undefined) => {
    if (approximationApplied$.getValue() !== value) {
      approximationApplied$.next(value);
    }
  };

  return {
    cleanup: () => {
      syncSavedSearch.unsubscribe();
      syncProjectRoutingOverrides.unsubscribe();
      const sourceId = esqlSource$.getValue()?.id;
      if (sourceId) {
        discoverServices.dataSourceService.unregisterEsqlSource(sourceId);
        unregisterFromDataViewsCache(sourceId);
      }
    },
    esqlSource$,
    missingDataViewError$,
    internalApi: {
      setApproximationApplied,
    },
    api: {
      setDataSources,
      dataSources$,
      savedSearch$,
      filters$,
      setFilters,
      query$,
      setQuery,
      projectRoutingOverrides$,
      esql$,
      approximationApplied$,
      canEditUnifiedSearch,
      setColumns,
    },
    stateManager,
    anyStateChange$: tabChange$,
    getTab: () => panelTab,
    updateTableSettings,
    reinitializeState,
  };
};
