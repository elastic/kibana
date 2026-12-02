/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep, differenceBy, omit } from 'lodash';
import { i18n } from '@kbn/i18n';
import type { DataViewSpec, QueryState } from '@kbn/data-plugin/common';
import { SavedObjectNotFound } from '@kbn/kibana-utils-plugin/common';
import { isEmptyEsqlQuery, isOfAggregateQueryType, isOfQueryType } from '@kbn/es-query';
import type { DataView } from '@kbn/data-views-plugin/common';
import { getInitialESQLQuery } from '@kbn/esql-utils';
import { NL_TO_ESQL_ROUTE } from '@kbn/esql-types';
import { ESQLEditorTelemetryService } from '@kbn/esql-editor';
import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';
import { MAX_TAB_LABEL_LENGTH } from '@kbn/discover-session-constants';
import type { TabItem } from '@kbn/unified-tabs';
import { MAX_DISCOVER_SESSION_TABS, type DiscoverSession } from '@kbn/saved-search-plugin/common';
import type { UISession } from '@kbn/data-plugin/public';
import type { OpenInNewTabParams } from '../../../../../context_awareness/types';
import { ProfileStateType, type ProfileStateMap } from '../../../../../../common/context_awareness';
import { createDataSource } from '../../../../../../common/data_sources/utils';
import type { DiscoverAppState, TabState } from '../types';
import { selectAllTabs, selectRecentlyClosedTabs, selectTab } from '../selectors';
import {
  internalStateSlice,
  discardFlyoutsOnTabChange,
  type TabActionPayload,
  type InternalStateThunkActionCreator,
} from '../internal_state';
import {
  createTabRuntimeState,
  selectCurrentProfileUrlState,
  getTabDataView,
  selectTabRuntimeState,
  selectInitialUnifiedHistogramLayoutPropsMap,
  selectTabRuntimeInternalState,
} from '../runtime_state';
import {
  APP_STATE_URL_KEY,
  GLOBAL_STATE_URL_KEY,
  NEW_TAB_ID,
  PROFILE_STATE_URL_KEY,
} from '../../../../../../common/constants';
import { createInternalStateAsyncThunk, createTabItem } from '../utils';
import {
  forgetDiscoverSession,
  rememberDiscoverSession,
} from '../../../../../services/discover_recently_accessed_service';
import { setBreadcrumbs } from '../../../../../utils/breadcrumbs';
import { DEFAULT_TAB_STATE } from '../constants';
import type { DiscoverAppLocatorParams } from '../../../../../../common';
import { parseAppLocatorParams } from '../../../../../../common/app_locator_get_location';
import type { InitialTabState } from '../../../../../plugin_imports/initial_tab_state_service';
import { fetchData } from './tab_state';
import { fromSavedObjectTabToTabState } from '../tab_mapping_utils';
import { initializeAndSync, stopSyncing } from './tab_sync';
import { assignSessionDataViewIds } from '../../utils/assign_session_data_view_ids';
import { clearOutdatedTabUrlState } from '../../utils/cleanup_url_state';
import { showSessionWarnings } from '../../../../../session';

export const setTabs: InternalStateThunkActionCreator<
  [Parameters<typeof internalStateSlice.actions.setTabs>[0]]
> = (params) =>
  function setTabsThunkFn(
    dispatch,
    getState,
    {
      runtimeStateManager,
      tabsStorageManager,
      getCascadedDocumentsStateManager,
      getContextAwarenessToolkit,
      services,
      searchSessionManager,
    }
  ) {
    const previousState = getState();
    const discoverSessionChanged =
      params.updatedDiscoverSession &&
      previousState.persistedDiscoverSession &&
      params.updatedDiscoverSession.id !== previousState.persistedDiscoverSession?.id;

    const previousTabs = selectAllTabs(previousState);
    const removedTabs = discoverSessionChanged
      ? previousTabs
      : differenceBy(previousTabs, params.allTabs, differenceIterateeByTabId);
    const addedTabs = discoverSessionChanged
      ? params.allTabs
      : differenceBy(params.allTabs, previousTabs, differenceIterateeByTabId);
    const justRemovedTabs: TabState[] = [];

    for (const tab of removedTabs) {
      const newRecentlyClosedTab: TabState = { ...tab };
      // make sure to get the latest internal and app state from runtime state manager before deleting the runtime state
      newRecentlyClosedTab.initialInternalState =
        selectTabRuntimeInternalState({ runtimeStateManager, tabState: tab, services }) ??
        cloneDeep(tab.initialInternalState);
      newRecentlyClosedTab.attributes = cloneDeep(tab.attributes);
      newRecentlyClosedTab.appState = cloneDeep(tab.appState);
      newRecentlyClosedTab.globalState = cloneDeep(tab.globalState);
      newRecentlyClosedTab.profileState = cloneDeep(tab.profileState);
      newRecentlyClosedTab.skipInitialFetch = false;
      justRemovedTabs.push(newRecentlyClosedTab);

      dispatch(disconnectTab({ tabId: tab.id }));

      // Only tabs closed by the user lose their cache. Opening or saving a Discover session
      // swaps the tabs instead, and reopening that session brings the same tabs back.
      if (!params.updatedDiscoverSession) {
        searchSessionManager.forgetTab(tab.id);
      }
    }

    // Wait to delete runtime state until after all removed tabs
    // are disconnected to avoid undefined errors in side effects
    for (const tab of removedTabs) {
      delete runtimeStateManager.tabs.byId[tab.id];
    }

    for (const tab of addedTabs) {
      runtimeStateManager.tabs.byId[tab.id] = createTabRuntimeState({
        services,
        cascadedDocumentsStateManager: getCascadedDocumentsStateManager(tab.id),
        toolkit: getContextAwarenessToolkit(tab.id),
        initialValues: {
          unifiedHistogramLayoutPropsMap: tab.duplicatedFromId
            ? selectInitialUnifiedHistogramLayoutPropsMap(runtimeStateManager, tab.duplicatedFromId)
            : undefined,
        },
      });
    }

    const selectedTabRuntimeState = selectTabRuntimeState(
      runtimeStateManager,
      params.selectedTabId
    );

    if (selectedTabRuntimeState) {
      selectedTabRuntimeState.scopedEbtManager$.getValue().setAsActiveManager();
    }

    dispatch(
      internalStateSlice.actions.setTabs({
        ...params,
        recentlyClosedTabs: tabsStorageManager.getNRecentlyClosedTabs({
          previousOpenTabs: previousTabs,
          previousRecentlyClosedTabs: params.recentlyClosedTabs,
          nextOpenTabs: params.allTabs,
          justRemovedTabs,
        }),
      })
    );
  };

export const updateTabs: InternalStateThunkActionCreator<
  [
    {
      items: TabState[] | TabItem[];
      selectedItem: TabState | TabItem | null;
      updatedDiscoverSession?: DiscoverSession;
    },
    void,
  ],
  Promise<void>
> = ({ items, selectedItem, updatedDiscoverSession }) =>
  async function updateTabsThunkFn(
    dispatch,
    getState,
    { services, runtimeStateManager, tabsStorageManager, urlStateStorage, searchSessionManager }
  ) {
    const currentState = getState();
    const currentTab = selectTab(currentState, currentState.tabs.unsafeCurrentId);
    const currentTabRuntimeState = selectTabRuntimeState(runtimeStateManager, currentTab.id);

    const updatedTabs = items.map<TabState>((item) => {
      const existingTab = selectTab(currentState, item.id);

      const tab: TabState = {
        ...DEFAULT_TAB_STATE,
        ...{
          globalState: {
            timeRange: services.timefilter.getTime(),
            refreshInterval: services.timefilter.getRefreshInterval(),
            filters: services.filterManager.getGlobalFilters(),
          },
        },
        ...existingTab,
        ...omit(item, 'initializationState'),
      };

      if (existingTab) {
        return tab;
      }

      // TODO: these lines can likely be removed since `item` is already spread to `tab` above
      // the following assignments for appState, globalState, and dataRequestParams are for supporting `openInNewTab` action
      tab.attributes = 'attributes' in item ? cloneDeep(item.attributes) : tab.attributes;
      tab.appState = 'appState' in item ? cloneDeep(item.appState) : tab.appState;
      tab.globalState = 'globalState' in item ? cloneDeep(item.globalState) : tab.globalState;
      tab.dataRequestParams =
        'dataRequestParams' in item ? item.dataRequestParams : tab.dataRequestParams;

      if (item.duplicatedFromId) {
        // the new tab was created by duplicating an existing tab
        const existingTabToDuplicateFrom = selectTab(currentState, item.duplicatedFromId);

        if (!existingTabToDuplicateFrom) {
          return tab;
        }

        tab.initialInternalState =
          selectTabRuntimeInternalState({
            runtimeStateManager,
            tabState: existingTabToDuplicateFrom,
            services,
          }) ?? cloneDeep(existingTabToDuplicateFrom.initialInternalState);
        tab.attributes = cloneDeep(existingTabToDuplicateFrom.attributes);
        tab.appState = cloneDeep(existingTabToDuplicateFrom.appState);
        tab.globalState = cloneDeep(existingTabToDuplicateFrom.globalState);
        tab.profileState = cloneDeep(existingTabToDuplicateFrom.profileState);
        tab.uiState = cloneDeep(existingTabToDuplicateFrom.uiState);
        // Carry over auto-refresh. Prefer the live timefilter when duplicating
        // the current tab so an in-progress interval is not replaced by defaults.
        const refreshInterval =
          existingTabToDuplicateFrom.id === currentTab.id
            ? services.timefilter.getRefreshInterval()
            : (existingTabToDuplicateFrom.globalState.refreshInterval ??
              services.timefilter.getRefreshInterval());
        tab.globalState = {
          ...tab.globalState,
          refreshInterval: cloneDeep(refreshInterval),
        };
      } else if (item.restoredFromId) {
        // the new tab was created by restoring a recently closed tab
        const recentlyClosedTabToRestore = selectRecentlyClosedTabs(currentState).find(
          (t) => t.id === item.restoredFromId
        );

        if (!recentlyClosedTabToRestore) {
          return tab;
        }

        tab.initialInternalState = cloneDeep(recentlyClosedTabToRestore.initialInternalState);
        tab.attributes = cloneDeep(recentlyClosedTabToRestore.attributes);
        tab.appState = cloneDeep(recentlyClosedTabToRestore.appState);
        tab.globalState = cloneDeep(recentlyClosedTabToRestore.globalState);
        tab.profileState = services.profileStateRegistry.pickStateByType({
          profileStateMap: recentlyClosedTabToRestore.profileState,
          stateTypes: [ProfileStateType.Persistent, ProfileStateType.Url],
          defaultsHandling: 'strip',
        });
        tab.uiState = {
          ...tab.uiState,
          visor: recentlyClosedTabToRestore.uiState.visor,
        };
      } else if (!('appState' in item)) {
        // the new tab is a fresh one
        const currentQuery = currentTab.appState.query;
        const currentDataView = getTabDataView(currentTabRuntimeState);

        tab.skipInitialFetch = true;
        const currentRefreshInterval =
          tab.globalState.refreshInterval ?? services.timefilter.getRefreshInterval();
        tab.globalState = {
          ...tab.globalState,
          refreshInterval: { ...currentRefreshInterval, pause: true },
        };

        if (!currentQuery || !currentDataView) {
          return tab;
        }

        tab.appState = {
          ...(isOfAggregateQueryType(currentQuery) ? { query: { esql: '' } } : {}),
          dataSource: createDataSource({
            dataView: currentDataView,
            query: currentQuery,
          }),
        };

        // Empty ES|QL has no dataViewId in app state. Keep the previous tab's
        // data view so init does not fall back to the default and refetch fields.
        if (isOfAggregateQueryType(currentQuery)) {
          tab.initialInternalState = {
            ...tab.initialInternalState,
            serializedSearchSource: {
              ...tab.initialInternalState?.serializedSearchSource,
              index: currentDataView.isPersisted() ? currentDataView.id : currentDataView.toSpec(),
            },
          };
        }
      }

      return tab;
    });

    const selectedTab = selectedItem ?? currentTab;
    const selectedTabHasChanged = selectedTab.id !== currentTab.id;

    // If changing tabs, stop syncing the current tab before updating any URL state
    if (selectedTabHasChanged) {
      dispatch(stopSyncing({ tabId: currentTab.id }));
    }

    // Push the selected tab ID to the URL, which creates a new browser history entry.
    // This must be done before setting other URL state, which replace the history entry
    // in order to avoid creating multiple browser history entries when switching tabs.
    await tabsStorageManager.pushSelectedTabIdToUrl(selectedTab.id);

    if (selectedTabHasChanged) {
      const nextTab = updatedTabs.find((tab) => tab.id === selectedTab.id);
      const nextTabRuntimeState = selectTabRuntimeState(runtimeStateManager, selectedTab.id);
      const nextTabDataStateContainer = nextTabRuntimeState?.dataStateContainer$.getValue();

      if (nextTab && nextTabDataStateContainer) {
        const { timeRange, refreshInterval, filters: globalFilters } = nextTab.globalState;
        const { filters: appFilters, query } = nextTab.appState;
        const profileStateForUrl = selectCurrentProfileUrlState({
          runtimeStateManager,
          tabId: nextTab.id,
          profileStateMap: nextTab.profileState,
          profileStateRegistry: services.profileStateRegistry,
        });

        await Promise.all([
          urlStateStorage.set<QueryState>(
            GLOBAL_STATE_URL_KEY,
            {
              time: timeRange,
              refreshInterval,
              filters: globalFilters,
            },
            { replace: true }
          ),
          urlStateStorage.set<DiscoverAppState>(APP_STATE_URL_KEY, nextTab.appState, {
            replace: true,
          }),
          urlStateStorage.set(PROFILE_STATE_URL_KEY, profileStateForUrl, { replace: true }),
        ]);

        services.timefilter.setTime(timeRange ?? services.timefilter.getTimeDefaults());
        services.timefilter.setRefreshInterval(
          refreshInterval ?? services.timefilter.getRefreshIntervalDefaults()
        );
        services.filterManager.setGlobalFilters(cloneDeep(globalFilters ?? []));
        services.filterManager.setAppFilters(cloneDeep(appFilters ?? []));
        services.data.query.queryString.setQuery(
          query ?? services.data.query.queryString.getDefaultQuery()
        );

        if (nextTab.dataRequestParams.searchSessionId) {
          services.data.search.session.continue(nextTab.dataRequestParams.searchSessionId, true);

          if (nextTab.dataRequestParams.isSearchSessionRestored) {
            searchSessionManager.pushSearchSessionIdToURL(
              nextTab.dataRequestParams.searchSessionId,
              { replace: true }
            );
          }
        }

        if (!nextTab.dataRequestParams.isSearchSessionRestored) {
          searchSessionManager.removeSearchSessionIdFromURL({ replace: true });
        }

        dispatch(initializeAndSync({ tabId: nextTab.id }));

        if (nextTab.forceFetchOnSelect && !isEmptyEsqlQuery(nextTab.appState.query)) {
          nextTabDataStateContainer.reset();
          dispatch(fetchData({ tabId: nextTab.id }));
        }
      } else {
        await Promise.all([
          urlStateStorage.set(GLOBAL_STATE_URL_KEY, undefined, { replace: true }),
          urlStateStorage.set(APP_STATE_URL_KEY, undefined, { replace: true }),
          urlStateStorage.set(PROFILE_STATE_URL_KEY, undefined, { replace: true }),
        ]);
        searchSessionManager.removeSearchSessionIdFromURL({ replace: true });
        services.data.search.session.reset();
      }

      dispatch(discardFlyoutsOnTabChange());
    }

    dispatch(
      setTabs({
        allTabs: updatedTabs,
        selectedTabId: selectedTab.id,
        recentlyClosedTabs: selectRecentlyClosedTabs(currentState),
        updatedDiscoverSession,
      })
    );
  };

export const initializeTabs = createInternalStateAsyncThunk(
  'internalState/initializeTabs',
  async function initializeTabsThunkFn(
    {
      discoverSessionId,
      shouldClearAllTabs,
    }: { discoverSessionId: string | undefined; shouldClearAllTabs?: boolean },
    {
      dispatch,
      getState,
      extra: { services, tabsStorageManager, customizationContext, urlStateStorage },
    }
  ) {
    const { userId: existingUserId, spaceId: existingSpaceId } = getState();

    const getUserId = async () => {
      try {
        return (await services.core.security?.authc.getCurrentUser()).profile_uid ?? '';
      } catch {
        // ignore as user id might be unavailable for some deployments
        return '';
      }
    };

    const getSpaceId = async () => {
      try {
        return (await services.spaces?.getActiveSpace())?.id ?? '';
      } catch {
        // ignore
        return '';
      }
    };

    const loadPersistedDiscoverSession = async () => {
      if (!discoverSessionId) {
        return undefined;
      }
      try {
        const { session, warnings } = await services.discoverSessionService.get(discoverSessionId);

        if (warnings.length) {
          showSessionWarnings({ session, warnings, core: services.core });
        }

        // Fill an omitted refresh interval once so the baseline matches the inherited value.
        const tabsMissingRefreshInterval = session.tabs.filter(
          (tab) => tab.timeRestore && tab.refreshInterval === undefined
        );

        if (tabsMissingRefreshInterval.length === 0) {
          return session;
        }

        const refreshInterval =
          urlStateStorage.get<QueryState>(GLOBAL_STATE_URL_KEY)?.refreshInterval ??
          services.timefilter.getRefreshInterval();

        return {
          ...session,
          tabs: session.tabs.map((tab) => {
            if (!tab.timeRestore || tab.refreshInterval !== undefined) {
              return tab;
            }

            return { ...tab, refreshInterval };
          }),
        };
      } catch (error) {
        if (error instanceof SavedObjectNotFound) {
          forgetDiscoverSession(services.core.http, services.chrome, discoverSessionId);
        }
        throw error;
      }
    };

    const [userId, spaceId, persistedDiscoverSession] = await Promise.all([
      existingUserId === undefined ? getUserId() : existingUserId,
      existingSpaceId === undefined ? getSpaceId() : existingSpaceId,
      loadPersistedDiscoverSession(),
    ]);

    if (customizationContext.displayMode === 'standalone' && persistedDiscoverSession) {
      rememberDiscoverSession(services.core.http, services.chrome, persistedDiscoverSession);
      setBreadcrumbs({ services, titleBreadcrumbText: persistedDiscoverSession.title });
    }

    const byValueEmbeddableTab = services.embeddableEditor.getByValueTab();
    const byValueEmbeddableTabState = byValueEmbeddableTab
      ? fromSavedObjectTabToTabState({
          tab: byValueEmbeddableTab,
          profileStateRegistry: services.profileStateRegistry,
        })
      : undefined;

    const initialTabState = services.getScopedHistory<InitialTabState>()?.location.state;
    const { outdatedSelectedTab, hasNewSavedVersion, ...initialTabsState } =
      tabsStorageManager.loadLocally({
        userId,
        spaceId,
        persistedDiscoverSession,
        shouldClearAllTabs,
        defaultTabState: byValueEmbeddableTabState ?? DEFAULT_TAB_STATE,
        // Assign IDs before mapping saved tabs, using the incoming link and same-session local tabs.
        prepareSession: (session, localTabs, selectedTabId) =>
          assignSessionDataViewIds(session, localTabs, {
            tabId: selectedTabId ?? session.tabs[0]?.id,
            dataViewSpec: initialTabState?.dataViewSpec,
          }),
      });

    // Hand the location state over to the tab initialization before updating the URL below, which
    // discards it, so initial state such as ad hoc data view specs is passed on
    services.initialTabStateService.capture(initialTabState);

    // Clear a stale draft URL unless navigation explicitly supplies initial tab state.
    if (!initialTabState && outdatedSelectedTab) {
      const selectedTab = initialTabsState.allTabs.find(
        ({ id }) => id === initialTabsState.selectedTabId
      );

      await clearOutdatedTabUrlState({
        tab: outdatedSelectedTab,
        timeRestore: selectedTab?.attributes.timeRestore ?? false,
        urlStateStorage,
        profileStateRegistry: services.profileStateRegistry,
      });
    }

    // Replace instead of push the tab ID to the URL on initialization in order to
    // avoid capturing a browser history entry with a potentially empty _tab state
    await tabsStorageManager.pushSelectedTabIdToUrl(initialTabsState.selectedTabId, {
      replace: true,
    });

    dispatch(setTabs(initialTabsState));

    if (hasNewSavedVersion) {
      services.toastNotifications.addInfo({
        title: i18n.translate('discover.sessionReplacedToast.title', {
          defaultMessage: 'Discover session updated externally',
        }),
        text: i18n.translate('discover.sessionReplacedToast.text', {
          defaultMessage:
            'The latest saved version has been loaded. Any unsaved changes are available in recently closed tabs.',
        }),
        'data-test-subj': 'discoverSessionReplacedToast',
      });
    }

    return {
      userId,
      spaceId,
      // The prepared session, so the fulfilled reducer keeps the same baseline setTabs stored.
      persistedDiscoverSession: initialTabsState.updatedDiscoverSession,
    };
  }
);

export const restoreTab: InternalStateThunkActionCreator<[{ restoreTabId: string }]> = ({
  restoreTabId,
}) =>
  function restoreTabThunkFn(dispatch, getState) {
    const currentState = getState();

    // Restoring the 'new' tab ID is a no-op because it represents a placeholder for creating new tabs,
    // not an actual tab that can be restored.
    if (restoreTabId === currentState.tabs.unsafeCurrentId || restoreTabId === NEW_TAB_ID) {
      return;
    }

    const currentTabs = selectAllTabs(currentState);
    const currentTab = selectTab(currentState, currentState.tabs.unsafeCurrentId);

    let items = currentTabs;
    // search among open tabs
    let selectedItem = items.find((tab) => tab.id === restoreTabId);

    if (!selectedItem) {
      // search among recently closed tabs
      const recentlyClosedTabs = selectRecentlyClosedTabs(currentState);
      const closedTab = recentlyClosedTabs.find((tab) => tab.id === restoreTabId);
      if (closedTab) {
        // reopening one of the closed tabs
        selectedItem = omit(closedTab, 'closedAt');
        items = [...items, closedTab];
      }
    }

    return dispatch(
      updateTabs({
        items,
        // TODO: should we even call updateTabs if selectedItem is not found or just return?
        selectedItem: selectedItem || currentTab,
      })
    );
  };

export const openInNewTab: InternalStateThunkActionCreator<
  [
    {
      tabLabel?: string;
      appState?: TabState['appState'];
      globalState?: TabState['globalState'];
      searchSessionId?: string;
      dataViewSpec?: DataViewSpec;
      profileState?: ProfileStateMap;
      forceInitialFetch?: boolean;
    },
  ],
  Promise<void>
> = ({
  tabLabel,
  appState,
  globalState,
  searchSessionId,
  dataViewSpec,
  profileState,
  forceInitialFetch,
}) =>
  function openInNewTabThunkFn(dispatch, getState) {
    const initialAppState = appState ? cloneDeep(appState) : {};
    const initialGlobalState = globalState ? cloneDeep(globalState) : {};
    const currentState = getState();
    const currentTabs = selectAllTabs(currentState);

    const newDefaultTab: TabState = {
      ...DEFAULT_TAB_STATE,
      ...createTabItem(currentTabs),
      appState: initialAppState,
      globalState: initialGlobalState,
      profileState: cloneDeep(profileState) ?? {},
    };

    if (tabLabel) {
      newDefaultTab.label = tabLabel;
    }

    if (forceInitialFetch) {
      newDefaultTab.forceInitialFetch = true;
    }

    if (searchSessionId) {
      newDefaultTab.initialInternalState = {
        ...newDefaultTab.initialInternalState,
        searchSessionId,
      };
    }

    if (dataViewSpec) {
      newDefaultTab.initialInternalState = {
        ...newDefaultTab.initialInternalState,
        serializedSearchSource: { index: dataViewSpec },
      };
    }

    return dispatch(
      updateTabs({ items: [...currentTabs, newDefaultTab], selectedItem: newDefaultTab })
    );
  };

const askAiFailedErrorTitle = i18n.translate('discover.askAi.generationFailedTitle', {
  defaultMessage: 'Could not generate a query from your prompt',
});

/**
 * Generates an ES|QL query from the natural language prompt, with the given tab's query and filters as context, and opens it in a new tab
 */
export const openAskInEsqlTab: InternalStateThunkActionCreator<
  [TabActionPayload<{ dataView: DataView; prompt: string; signal: AbortSignal }>],
  Promise<void>
> = ({ tabId, dataView, prompt, signal }) =>
  async function openAskInEsqlTabThunkFn(dispatch, getState, { services }) {
    if (selectAllTabs(getState()).length >= MAX_DISCOVER_SESSION_TABS) {
      services.toastNotifications.addWarning({
        title: i18n.translate('discover.askAi.tabLimitReachedTitle', {
          defaultMessage: 'Tab limit reached',
        }),
        text: i18n.translate('discover.askAi.tabLimitReachedText', {
          defaultMessage: 'Close a tab to open the generated query in a new one.',
        }),
      });
      return;
    }

    const { appState, globalState, uiState } = selectTab(getState(), tabId);
    // Unsubmitted edits to the query and the time range live in the search draft, so the new tab
    // gets what the query bar shows rather than what was last submitted
    const { searchDraft } = uiState;
    const liveQuery = searchDraft?.query ?? appState.query;
    const query = isOfQueryType(liveQuery) ? liveQuery : undefined;
    const draftTimeRange =
      searchDraft?.dateRangeFrom && searchDraft?.dateRangeTo
        ? { from: searchDraft.dateRangeFrom, to: searchDraft.dateRangeTo }
        : undefined;
    const filters = [...(appState.filters ?? []), ...(globalState.filters ?? [])];
    const timeRange = draftTimeRange ?? globalState.timeRange ?? services.timefilter.getTime();
    const currentQuery = getInitialESQLQuery(dataView, query, filters);

    // Reported with the same event as the ES|QL editor's natural language input
    const startTime = Date.now();
    const telemetryService = new ESQLEditorTelemetryService(services.analytics);
    const trackGeneration = (
      result:
        | { success: true; generatedQueryLength: number }
        | { success: false; errorCode?: string }
    ) =>
      telemetryService.trackVisorNlSubmitted({
        source: 'discover_ask_ai',
        nlLength: prompt.length,
        contextQueryLength: currentQuery.length,
        durationMs: Date.now() - startTime,
        ...result,
      });

    let generatedQuery: string | undefined;
    try {
      const { content } = await services.http.post<{ content: string }>(NL_TO_ESQL_ROUTE, {
        body: JSON.stringify({ nlInstruction: prompt, currentQuery }),
        signal,
      });
      generatedQuery = content;
    } catch (error) {
      if (signal.aborted) return;
      const { body } = error as IHttpFetchError<ResponseErrorBody>;
      trackGeneration({
        success: false,
        errorCode: body?.statusCode ? String(body.statusCode) : undefined,
      });
      services.toastNotifications.addDanger({ title: body?.message ?? askAiFailedErrorTitle });
      return;
    }
    if (signal.aborted) return;
    if (!generatedQuery) {
      trackGeneration({ success: false });
      services.toastNotifications.addDanger({ title: askAiFailedErrorTitle });
      return;
    }
    trackGeneration({ success: true, generatedQueryLength: generatedQuery.length });

    await dispatch(
      openInNewTab({
        // The prompt names the tab, within the length the saved session allows
        tabLabel: prompt.slice(0, MAX_TAB_LABEL_LENGTH),
        appState: { query: { esql: generatedQuery } },
        globalState: { timeRange },
        // Sending the prompt is an explicit search, so the results show without another run
        forceInitialFetch: true,
      })
    );
  };

export const openInNewTabExtPointAction: InternalStateThunkActionCreator<
  [OpenInNewTabParams],
  Promise<void>
> = ({ query, tabLabel, timeRange, esqlApproximation }) =>
  function openInNewTabExtPointActionThunkFn(dispatch) {
    const appState: TabState['appState'] = { query, esqlApproximation };
    const globalState: TabState['globalState'] = { timeRange };

    return dispatch(
      openInNewTab({
        appState,
        globalState,
        tabLabel,
      })
    );
  };

export const openSearchSessionInNewTab: InternalStateThunkActionCreator<
  [
    {
      searchSession: UISession;
    },
  ],
  Promise<void>
> = ({ searchSession }) =>
  async function openSearchSessionInNewTabThunkFn(dispatch, _getState, { services }) {
    const restoreState = searchSession.restoreState as DiscoverAppLocatorParams;

    if (!restoreState.searchSessionId) {
      return;
    }

    const {
      appState,
      globalState: originalGlobalState,
      profileUrlState,
      state: { dataViewSpec, profileState: persistentProfileState },
    } = parseAppLocatorParams(restoreState, services.profileStateRegistry);
    const profileState = services.profileStateRegistry.mergeState(
      persistentProfileState,
      profileUrlState
    );

    const globalState: TabState['globalState'] = {};
    if (originalGlobalState?.time) {
      globalState.timeRange = originalGlobalState.time;
    }
    if (originalGlobalState?.refreshInterval) {
      globalState.refreshInterval = originalGlobalState.refreshInterval;
    }
    if (originalGlobalState?.filters) {
      globalState.filters = originalGlobalState.filters;
    }

    return dispatch(
      openInNewTab({
        tabLabel: searchSession.name,
        searchSessionId: restoreState.searchSessionId,
        appState,
        globalState,
        dataViewSpec,
        profileState,
      })
    );
  };

export const clearRecentlyClosedTabs: InternalStateThunkActionCreator = () =>
  function clearRecentlyClosedTabsThunkFn(dispatch, getState) {
    const currentState = getState();
    return dispatch(
      setTabs({
        allTabs: selectAllTabs(currentState),
        selectedTabId: currentState.tabs.unsafeCurrentId,
        recentlyClosedTabs: [],
      })
    );
  };

export const disconnectTab: InternalStateThunkActionCreator<[TabActionPayload]> = ({ tabId }) =>
  function disconnectTabThunkFn(dispatch, __, { runtimeStateManager }) {
    const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tabId);
    tabRuntimeState.dataStateContainer$.getValue()?.cancel();
    dispatch(stopSyncing({ tabId }));
    tabRuntimeState.customizationService$.getValue()?.cleanup();
    dispatch(internalStateSlice.actions.disconnectTab({ tabId }));
  };

/** Clears the runtime state of a tab so it can be initialized again from its tab state */
export const clearTabRuntimeState: InternalStateThunkActionCreator<
  [TabActionPayload],
  Promise<void>
> = ({ tabId }) =>
  async function clearTabRuntimeStateThunkFn(
    dispatch,
    getState,
    { runtimeStateManager, urlStateStorage }
  ) {
    const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tabId);
    tabRuntimeState.dataStateContainer$.getValue()?.cancel();
    dispatch(stopSyncing({ tabId }));
    tabRuntimeState.customizationService$.getValue()?.cleanup();
    tabRuntimeState.dataStateContainer$.next(undefined);
    tabRuntimeState.customizationService$.next(undefined);
    tabRuntimeState.currentDataSource$.next(undefined);

    // The URL state of the current tab would otherwise override its tab state when initializing
    if (tabId === getState().tabs.unsafeCurrentId) {
      await Promise.all([
        urlStateStorage.set(APP_STATE_URL_KEY, undefined, { replace: true }),
        urlStateStorage.set(PROFILE_STATE_URL_KEY, undefined, { replace: true }),
      ]);
    }
  };

function differenceIterateeByTabId(tab: TabState) {
  return tab.id;
}
