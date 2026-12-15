/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView, DataViewSpec } from '@kbn/data-views-plugin/common';
import { isEmptyEsqlQuery, isOfAggregateQueryType } from '@kbn/es-query';
import type { AggregateQuery, Query } from '@kbn/es-query';
import { cloneDeep, isEqual, pick } from 'lodash';
import type { GlobalQueryStateFromUrl } from '@kbn/data-plugin/public';
import type { ControlPanelsState } from '@kbn/control-group-renderer';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';
import type { EsqlSource } from '@kbn/data-source';
import { internalStateSlice, type TabActionPayload } from '../internal_state';
import {
  getConfiguredDefaultEsqlQuery,
  getDefaultQuery,
  getInitialAppState,
} from '../../utils/get_initial_app_state';
import { TabInitializationStatus, type DiscoverAppState } from '..';
import type { DiscoverDataStateContainer } from '../../discover_data_state_container';
import { appendAdHocDataViews, loadDataViewListOnce } from './data_views';
import { loadDataAvailabilityOnce } from './data_availability';
import { setDataSource, setDataView } from './tab_state_data_view';
import { type AppStateUrl, cleanupUrlState } from '../../utils/cleanup_url_state';
import {
  canOpenWithoutPersistedDataViews,
  getInitialDataViewTarget,
  getMissingDataViewId,
  loadAndResolveDataView,
} from '../../utils/resolve_data_view';
import { isRefreshIntervalValid, isTimeRangeValid } from '../../../../../utils/validate_time';
import { getValidFilters } from '../../../../../utils/get_valid_filters';
import { APP_STATE_URL_KEY } from '../../../../../../common';
import { selectTabRuntimeState } from '../runtime_state';
import type { ConnectedCustomizationService } from '../../../../../customizations';
import { ProfileStateType, type ProfileStateMap } from '../../../../../../common/context_awareness';
import { selectTab } from '../selectors';
import type { TabState, TabStateGlobalState } from '../types';
import {
  GLOBAL_STATE_URL_KEY,
  PROFILE_STATE_URL_KEY,
  TAB_STATE_URL_KEY,
} from '../../../../../../common/constants';
import type { TabsUrlState } from '../../../../../../common/types';
import { fromSavedObjectTabToDataView } from '../tab_mapping_utils';
import {
  createInternalStateAsyncThunk,
  extractEsqlVariables,
  normalizeControlPanels,
} from '../utils';
import { isNonEmptyEsqlQuery } from '../../utils/is_non_empty_esql_query';
import { fetchData, updateAttributes } from './tab_state';
import { initializeAndSync } from './tab_sync';
import { resolveEsqlSource } from '../../../data_fetching/resolve_esql_source';

export interface InitializeSingleTabsParams {
  customizationService: ConnectedCustomizationService;
  dataStateContainer: DiscoverDataStateContainer;
  dataViewSpec: DataViewSpec | undefined;
  esqlControls: ControlPanelsState<OptionsListESQLControlState> | undefined;
  defaultUrlState: DiscoverAppState | undefined;
  profileState?: ProfileStateMap;
}

export interface InitializeSingleTabResult {
  showNoDataPage: boolean;
  /** The ID of the saved data view of the tab when it no longer exists */
  missingDataViewId?: string;
}

export const initializeSingleTab = createInternalStateAsyncThunk(
  'internalState/initializeSingleTab',
  async function initializeSingleTabThunkFn(
    {
      tabId,
      initializeSingleTabParams: {
        customizationService,
        dataStateContainer,
        dataViewSpec,
        esqlControls,
        defaultUrlState,
        profileState,
      },
    }: TabActionPayload<{ initializeSingleTabParams: InitializeSingleTabsParams }>,
    {
      dispatch,
      getState,
      extra: { services, runtimeStateManager, urlStateStorage, searchSessionManager },
    }
  ): Promise<InitializeSingleTabResult> {
    const { dataStateContainer$, customizationService$, scopedEbtManager$ } = selectTabRuntimeState(
      runtimeStateManager,
      tabId
    );

    /**
     * New tab initialization with the restored data if available
     */

    let tabInitialGlobalState: TabStateGlobalState | undefined;
    let tabInitialAppState: DiscoverAppState | undefined;
    let tabInitialInternalState: TabState['initialInternalState'] | undefined;

    const getTabState = () => selectTab(getState(), tabId);
    const tabState = getTabState();

    if (tabState.globalState) {
      tabInitialGlobalState = cloneDeep(tabState.globalState);
    }

    if (tabState.appState) {
      tabInitialAppState = cloneDeep(tabState.appState);
    }

    if (tabState.initialInternalState) {
      tabInitialInternalState = cloneDeep(tabState.initialInternalState);
    }

    // controls from the locator can come from old links, so they get the same normalization
    const normalizedEsqlControls = esqlControls && normalizeControlPanels(esqlControls);
    const controlGroupState = normalizedEsqlControls ?? tabState.attributes.controlGroupState;
    const initialEsqlVariables = extractEsqlVariables(controlGroupState ?? null);

    if (esqlControls) {
      dispatch(
        updateAttributes({
          tabId,
          attributes: {
            controlGroupState: normalizedEsqlControls,
          },
        })
      );
    }

    if (initialEsqlVariables.length) {
      dispatch(
        internalStateSlice.actions.setEsqlVariables({
          tabId,
          esqlVariables: initialEsqlVariables,
        })
      );
    }

    const defaultPersistentProfileState = services.profileStateRegistry.pickStateByType({
      profileStateMap: profileState,
      stateTypes: [ProfileStateType.Persistent],
    });

    const { persistedDiscoverSession, defaultProfileEsqlQuery } = getState();
    const persistedTab = persistedDiscoverSession?.tabs.find((tab) => tab.id === tabId);
    const locationStateHasDataViewSpec = Boolean(dataViewSpec);

    const readUrlState = () => {
      const urlGlobalState = urlStateStorage.get<GlobalQueryStateFromUrl>(GLOBAL_STATE_URL_KEY);
      const urlAppState = {
        ...tabInitialAppState,
        ...(defaultUrlState ??
          cleanupUrlState(
            urlStateStorage.get<AppStateUrl>(APP_STATE_URL_KEY),
            services.uiSettings
          )),
      };
      const hasGlobalState = Object.keys(urlGlobalState || {}).length > 0;
      const restoredQuery = urlAppState?.query ?? persistedTab?.serializedSearchSource.query;
      const configuredEsqlQuery = getConfiguredDefaultEsqlQuery({
        initialUrlState: urlAppState,
        hasGlobalState,
        persistedTab,
        services,
        defaultProfileEsqlQuery,
        locationStateHasDataViewSpec,
      });

      return {
        urlGlobalState,
        urlAppState,
        urlProfileState: services.profileStateRegistry.pickStateByType({
          profileStateMap: urlStateStorage.get<ProfileStateMap>(PROFILE_STATE_URL_KEY) ?? undefined,
          stateTypes: [ProfileStateType.Url],
        }),
        hasGlobalState,
        initialQuery: restoredQuery ?? configuredEsqlQuery,
      };
    };
    const loadDataAvailability = (query: Query | AggregateQuery | undefined) =>
      dispatch(loadDataAvailabilityOnce({ needsDataView: !isNonEmptyEsqlQuery(query) }));

    // Get a snapshot of the current URL state before any async work is done
    // to avoid race conditions if the URL changes during tab initialization,
    // e.g. if the user quickly switches tabs
    const tabStateBeforeAvailability = getTabState();
    const initialUrlState = readUrlState();

    await loadDataAvailability(initialUrlState.initialQuery);

    // Tab operations push the selected tab ID and state to the URL before rewriting every tab
    // state, so a URL changed while waiting only belongs to this tab if neither points elsewhere.
    const urlTabId = urlStateStorage.get<TabsUrlState>(TAB_STATE_URL_KEY)?.tabId;
    const isUrlOwnedByTab =
      getTabState() === tabStateBeforeAvailability && (!urlTabId || urlTabId === tabId);
    const { urlGlobalState, urlAppState, urlProfileState, hasGlobalState, initialQuery } =
      isUrlOwnedByTab ? readUrlState() : initialUrlState;
    const isEsqlMode = isOfAggregateQueryType(initialQuery);
    const { hasESData, hasDataView } = await loadDataAvailability(initialQuery);

    if (!hasESData && !hasDataView) {
      return { showNoDataPage: true };
    }

    // Started after the shared availability checks so the duration only covers loading this tab.
    const discoverTabLoadTracker = scopedEbtManager$
      .getValue()
      .trackPerformanceEvent('discoverLoadSavedSearch');

    const initialDataViewIdOrSpec = tabInitialInternalState?.serializedSearchSource?.index;
    // Unsaved tabs, like duplicated or restored ones, keep their data view in the initial state
    const { dataView: currentDataView, missingDataViewId } = persistedTab
      ? await fromSavedObjectTabToDataView({ tab: persistedTab, services })
      : {
          dataView: undefined,
          missingDataViewId: isEsqlMode
            ? undefined
            : await getMissingDataViewId({ dataViewIdOrSpec: initialDataViewIdOrSpec, services }),
        };
    const { dataViewId, initialAdHocDataViewSpec } = getInitialDataViewTarget({
      dataSource: urlAppState?.dataSource,
      initialDataViewIdOrSpec,
      currentDataView,
    });

    // A classic tab can't open with a deleted data view unless the URL or a replacement picked
    // by the user points to another one, so let the user select a replacement instead. ES|QL
    // tabs don't depend on the data view and open as usual. This is checked before the no data
    // fallback below, which would hide the tabs bar and block the other tabs.
    if (missingDataViewId && !isEsqlMode && (!dataViewId || dataViewId === missingDataViewId)) {
      await dispatch(loadDataViewListOnce());
      return { showNoDataPage: false, missingDataViewId };
    }

    const canOpen =
      hasDataView ||
      canOpenWithoutPersistedDataViews({
        isEsqlMode,
        locationStateHasDataViewSpec,
        dataViewId,
        initialAdHocDataViewSpec,
        currentDataView,
        adHocDataViews: runtimeStateManager.adHocDataViews$.getValue(),
        defaultProfileAdHocDataViewIds: getState().defaultProfileAdHocDataViewIds,
      });

    if (!canOpen) {
      return { showNoDataPage: true };
    }

    /**
     * Tab initialization
     */

    const resolveEsqlQuerySource = (esql: string) =>
      resolveEsqlSource({
        esql,
        services,
        esqlVariables: initialEsqlVariables,
        timeRange:
          urlGlobalState?.time ??
          tabInitialGlobalState?.timeRange ??
          services.data.query.timefilter.timefilter.getTime(),
      });

    // Decide the query the tab opens with, then resolve its data source once from it.
    const resolveOpeningState = async (): Promise<{
      query: Query | AggregateQuery | undefined;
      dataView: DataView;
      esqlSource?: EsqlSource;
    }> => {
      if (isNonEmptyEsqlQuery(initialQuery)) {
        return { query: initialQuery, ...(await resolveEsqlQuerySource(initialQuery.esql)) };
      }

      await dispatch(loadDataViewListOnce());

      // Classic and empty ES|QL tabs use this data view; a new tab otherwise derives its
      // default query from it, which can be ES|QL. For empty ES|QL, updateTabs stores the
      // previous tab's view on initialInternalState so dataViewId above is set.
      const { dataView } = await loadAndResolveDataView({
        dataViewId,
        locationDataViewSpec: dataViewSpec,
        initialAdHocDataViewSpec,
        currentDataView,
        isEsqlMode,
        services,
        savedDataViews: getState().savedDataViews,
        runtimeStateManager,
      });
      const query =
        initialQuery ??
        getDefaultQuery({
          initialUrlState: urlAppState,
          hasGlobalState,
          persistedTab,
          services,
          dataView,
          defaultProfileEsqlQuery,
          locationStateHasDataViewSpec,
        });

      if (isNonEmptyEsqlQuery(query)) {
        return { query, ...(await resolveEsqlQuerySource(query.esql)) };
      }
      return { query, dataView };
    };

    const { query: openingQuery, dataView, esqlSource } = await resolveOpeningState();

    if (!esqlSource && !dataView.isPersisted()) {
      dispatch(appendAdHocDataViews(dataView));
    }

    // Get the initial app state based on a combo of the URL and persisted tab saved search
    const initialAppState = getInitialAppState({
      initialUrlState: urlAppState,
      hasGlobalState,
      persistedTab,
      dataView,
      services,
      defaultProfileEsqlQuery,
      query: openingQuery,
    });

    // Filters of the deleted data view are rebound to the replacement so they remain editable and
    // saving the session no longer references the deleted data view. Scripted filters are also
    // disabled since their scripts may fail with the replacement data view.
    if (missingDataViewId && !esqlSource && dataView.id && initialAppState.filters) {
      const replacementDataViewId = dataView.id;
      initialAppState.filters = initialAppState.filters.map((filter) => {
        if (filter.meta.index !== missingDataViewId) {
          return filter;
        }

        const meta = { ...filter.meta, index: replacementDataViewId };

        if (filter.query?.script) {
          meta.disabled = true;
        }

        return { ...filter, meta };
      });
    }

    const initialGlobalState: TabStateGlobalState = {
      ...(persistedTab?.timeRestore && (esqlSource?.isTimeBased() ?? dataView.isTimeBased())
        ? pick(persistedTab, 'timeRange', 'refreshInterval')
        : undefined),
      ...tabInitialGlobalState,
    };

    if (urlGlobalState?.time) {
      initialGlobalState.timeRange = urlGlobalState.time;
    }

    if (urlGlobalState?.refreshInterval) {
      initialGlobalState.refreshInterval = urlGlobalState.refreshInterval;
    }

    if (urlGlobalState?.filters) {
      initialGlobalState.filters = urlGlobalState.filters;
    }

    dispatch(
      esqlSource
        ? setDataSource({ tabId, dataSource: esqlSource })
        : setDataView({ tabId, dataView })
    );

    /**
     * Sync global services
     */

    // Use a function to check if the current tab is still active
    // to ensure we are always checking the latest state
    const isCurrentTabActive = () => {
      const isTabSelected = getState().tabs.unsafeCurrentId === tabId;
      const currentTabState = getTabState() as TabState | undefined;
      const isTabDisconnected =
        currentTabState?.initializationState.initializationStatus ===
        TabInitializationStatus.Disconnected;
      return isTabSelected && Boolean(currentTabState) && !isTabDisconnected;
    };

    // Only update global services if this is still the current tab
    if (isCurrentTabActive()) {
      // Push the tab's initial search session ID to the URL if one exists,
      // unless it should be overridden by a search session ID already in the URL
      if (
        tabInitialInternalState?.searchSessionId &&
        !searchSessionManager.hasSearchSessionIdInURL()
      ) {
        searchSessionManager.pushSearchSessionIdToURL(tabInitialInternalState.searchSessionId, {
          replace: true,
        });
      }

      // Cleaning up the previous state
      services.filterManager.setAppFilters([]);
      services.data.query.queryString.clearQuery();

      if (initialGlobalState.timeRange && isTimeRangeValid(initialGlobalState.timeRange)) {
        services.timefilter.setTime(initialGlobalState.timeRange);
      }

      if (
        initialGlobalState.refreshInterval &&
        isRefreshIntervalValid(initialGlobalState.refreshInterval)
      ) {
        services.timefilter.setRefreshInterval(initialGlobalState.refreshInterval);
      }

      if (initialGlobalState.filters) {
        services.filterManager.setGlobalFilters(cloneDeep(initialGlobalState.filters));
      }

      if (initialAppState.filters) {
        services.filterManager.setAppFilters(cloneDeep(initialAppState.filters));
      }

      // some filters may not be valid for this context, so update
      // the filter manager with a modified list of valid filters
      const currentFilters = services.filterManager.getFilters();
      const validFilters = getValidFilters(dataView, currentFilters);
      if (!isEqual(currentFilters, validFilters)) {
        services.filterManager.setFilters(validFilters);
      }

      if (initialAppState.query) {
        services.data.query.queryString.setQuery(initialAppState.query);
      }
    }

    /**
     * Update state containers
     */

    // Initialize app and profile state together
    const mergedProfileState = services.profileStateRegistry.mergeState(
      tabState.profileState,
      defaultPersistentProfileState,
      urlProfileState
    );
    const initialProfileState = services.profileStateRegistry.pickStateByType({
      profileStateMap: mergedProfileState,
      stateTypes: [ProfileStateType.Ui, ProfileStateType.Persistent, ProfileStateType.Url],
      defaultsHandling: 'strip',
    });

    dispatch(
      internalStateSlice.actions.initializeTabState({
        tabId,
        initialAppState,
        initialProfileState,
      })
    );

    // Set runtime state
    customizationService$.next(customizationService);
    dataStateContainer$.next(dataStateContainer);

    // Begin syncing the state and trigger the initial fetch
    // if this is still the current tab, otherwise mark the
    // tab to fetch when selected

    // Skip the initial fetch for fresh "+" tabs and empty ES|QL queries.
    // skipInitialFetch is in-memory only and is lost on refresh. Empty ES|QL is
    // the persisted signal — restore the flag so a later switch to classic does
    // not treat the tab as search-on-page-load and get stuck in LOADING.
    const shouldSkipInitialFetch =
      tabState.skipInitialFetch || isEmptyEsqlQuery(initialAppState.query);

    if (shouldSkipInitialFetch && !tabState.skipInitialFetch) {
      dispatch(
        internalStateSlice.actions.setSkipInitialFetch({
          tabId,
          skipInitialFetch: true,
        })
      );
    }

    // An explicit search, e.g. a generated query, is not subject to discover:searchOnPageLoad.
    // The flag is consumed here so a restored copy of the tab behaves like any other.
    const { forceInitialFetch } = tabState;
    if (forceInitialFetch) {
      dispatch(
        internalStateSlice.actions.setForceInitialFetch({ tabId, forceInitialFetch: false })
      );
    }

    if (isCurrentTabActive()) {
      dispatch(initializeAndSync({ tabId }));

      if (!shouldSkipInitialFetch) {
        dispatch(fetchData({ tabId, initial: !forceInitialFetch }));
      }
    } else {
      dispatch(
        internalStateSlice.actions.setForceFetchOnSelect({
          tabId,
          forceFetchOnSelect: !shouldSkipInitialFetch,
        })
      );
    }

    discoverTabLoadTracker.reportEvent();

    return { showNoDataPage: false };
  }
);
