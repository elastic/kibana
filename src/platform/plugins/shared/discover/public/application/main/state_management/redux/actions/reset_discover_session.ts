/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverSession } from '@kbn/saved-search-plugin/common';
import { internalStateSlice } from '../internal_state';
import { selectTabRuntimeState } from '../runtime_state';
import { selectTab } from '../selectors';
import {
  fromSavedObjectTabToAppState,
  fromSavedObjectTabToDataView,
  fromSavedObjectTabToTabState,
} from '../tab_mapping_utils';
import {
  createInternalStateAsyncThunk,
  extractEsqlVariables,
  parseControlGroupJson,
} from '../utils';
import { setDataSource, setDataView } from './tab_state_data_view';
import { clearTabRuntimeState, updateTabs } from './tabs';
import { getInitialAppState } from '../../utils/get_initial_app_state';
import { isNonEmptyEsqlQuery } from '../../utils/is_non_empty_esql_query';
import type { DiscoverAppState, TabStateGlobalState } from '../types';
import { resolveEsqlSource } from '../../../data_fetching/resolve_esql_source';

export const resetDiscoverSession = createInternalStateAsyncThunk(
  'internalState/resetDiscoverSession',
  async (
    {
      updatedDiscoverSession,
      nextSelectedTabId,
      invalidateAllTabs,
      globalFiltersByTabId,
    }:
      | {
          updatedDiscoverSession?: DiscoverSession;
          nextSelectedTabId?: string;
          /** Treats every tab as changed, for an updated session that wasn't saved from the current tab state. */
          invalidateAllTabs?: boolean;
          /** Preserve live pinned filters when rebuilding tabs after a save. */
          globalFiltersByTabId?: Record<string, TabStateGlobalState['filters']>;
        }
      | undefined = {},
    { dispatch, getState, extra: { services, runtimeStateManager, searchSessionManager } }
  ) => {
    const state = getState();
    const discoverSession = updatedDiscoverSession ?? state.persistedDiscoverSession;

    if (!discoverSession) {
      return;
    }

    // If an updated session is provided, we know it has just been saved and all tab state is up to date.
    // Otherwise we're resetting the current session, and need to detect changes to mark tabs for refetch.
    // A session that changed on the server (e.g. restored from its history) may differ in any tab,
    // so every tab is invalidated and the cache of tabs that aren't selected is dropped.
    const unsavedTabIds = invalidateAllTabs
      ? discoverSession.tabs.map(({ id }) => id)
      : updatedDiscoverSession
        ? []
        : state.tabs.unsavedIds;
    const selectedTabId = nextSelectedTabId ?? state.tabs.unsafeCurrentId;
    const reinitializedTabIds: string[] = [];

    const allTabs = await Promise.all(
      discoverSession.tabs.map(async (tab) => {
        // On Revert, drop the cache of every unsaved tab, including tabs not selected since returning to Discover.
        if (unsavedTabIds.includes(tab.id)) {
          searchSessionManager.forgetTab(tab.id);
        }

        dispatch(internalStateSlice.actions.resetOnSavedSearchChange({ tabId: tab.id }));

        const existingTab = selectTab(state, tab.id);
        const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tab.id);
        const tabDataStateContainer = tabRuntimeState?.dataStateContainer$.getValue();
        let initialAppState: DiscoverAppState | undefined;

        if (tabDataStateContainer) {
          const { query } = tab.serializedSearchSource;
          const { dataView: savedDataView, missingDataViewId } = await fromSavedObjectTabToDataView(
            { tab, services }
          );
          let dataView = savedDataView;

          if (isNonEmptyEsqlQuery(query)) {
            const previousSource = tabRuntimeState.currentDataSource$.getValue();
            // Same variables and time range the tab is restored with, as in initializeSingleTab.
            const esqlVariables = extractEsqlVariables(parseControlGroupJson(tab.controlGroupJson));
            const { esqlSource, dataView: esqlDataView } = await resolveEsqlSource({
              esql: query.esql,
              services,
              esqlVariables,
              timeRange: tab.timeRestore ? tab.timeRange : existingTab?.globalState.timeRange,
              previousSourceId: previousSource?.kind === 'esql' ? previousSource.id : undefined,
            });
            dataView = esqlDataView;
            dispatch(setDataSource({ tabId: tab.id, dataSource: esqlSource }));
          } else if (dataView) {
            dispatch(setDataView({ tabId: tab.id, dataView }));
          } else if (missingDataViewId) {
            // The saved data view no longer exists, so instead of keeping the replacement with the
            // saved state, the tab is initialized again and asks for a replacement like when opened
            reinitializedTabIds.push(tab.id);

            return fromSavedObjectTabToTabState({
              tab,
              existingTab,
              profileStateRegistry: services.profileStateRegistry,
            });
          }

          initialAppState = getInitialAppState({
            initialUrlState: fromSavedObjectTabToAppState({ tab }),
            persistedTab: tab,
            dataView,
            services,
          });

          // Sidebar visibility is not saved tab state, so keep the current value when resetting.
          initialAppState.hideSidebar = existingTab?.appState.hideSidebar;
        }

        const tabState = fromSavedObjectTabToTabState({
          tab,
          existingTab,
          initialAppState,
          profileStateRegistry: services.profileStateRegistry,
        });

        // If the tab had changes, we force-fetch when selecting it so the data matches the UI state.
        // We don't need to do this for the current tab since it's already being synced.
        if (tab.id !== selectedTabId && unsavedTabIds.includes(tab.id)) {
          tabState.forceFetchOnSelect = true;
        }

        return tabState;
      })
    );

    if (globalFiltersByTabId) {
      for (const tab of allTabs) {
        tab.globalState.filters = globalFiltersByTabId[tab.id];
      }
    }

    const selectedTab = allTabs.find((tab) => tab.id === selectedTabId) ?? allTabs[0];

    // Torn down only once every tab state is ready, so a failed reset leaves the tabs usable
    await Promise.all(
      reinitializedTabIds.map((tabId) => dispatch(clearTabRuntimeState({ tabId })))
    );

    await dispatch(
      updateTabs({ items: allTabs, selectedItem: selectedTab, updatedDiscoverSession })
    );

    // Marked only once the tabs hold the saved state, which the initialization starts from
    for (const tabId of reinitializedTabIds) {
      dispatch(internalStateSlice.actions.resetTabInitialization({ tabId }));
    }
  }
);
