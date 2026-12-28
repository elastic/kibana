/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep } from 'lodash';
import { createDiscoverServicesMock } from '../../../../../__mocks__/services';
import { getDiscoverInternalStateMock } from '../../../../../__mocks__/discover_state.mock';
import {
  getTabDataView,
  internalStateActions,
  selectHasUnsavedChanges,
  selectTab,
  selectTabRuntimeState,
  TabInitializationStatus,
} from '..';
import type { InternalStateStore } from '../internal_state';
import { internalStateSlice } from '../internal_state';
import { getPersistedTabMock } from '../__mocks__/internal_state.mocks';
import * as tabsActions from './tabs';
import { createDiscoverSessionMock } from '@kbn/saved-search-plugin/common/mocks';
import { dataViewWithTimefieldMock } from '../../../../../__mocks__/data_view_with_timefield';
import { dataViewWithNoTimefieldMock } from '../../../../../__mocks__/data_view_no_timefield';
import { createResolvedMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { mockControlState } from '../../../../../__mocks__/esql_controls';
import { createDataViewDataSource, DataSourceType } from '../../../../../../common/data_sources';
import * as resolveEsqlSourceModule from '../../../data_fetching/resolve_esql_source';

const markUnsavedTabs = (internalState: InternalStateStore, tabIds: string[]) =>
  internalState.dispatch(
    internalStateSlice.actions.setUnsavedChanges({
      hasUnsavedChanges: true,
      unsavedTabIds: tabIds,
    })
  );

export const setup = async () => {
  const services = createDiscoverServicesMock();
  const {
    internalState,
    runtimeStateManager,
    searchSessionManager,
    initializeTabs,
    initializeSingleTab,
    switchToTab,
  } = getDiscoverInternalStateMock({
    services,
    persistedDataViews: [dataViewWithTimefieldMock, dataViewWithNoTimefieldMock],
  });
  const persistedTab1 = getPersistedTabMock({
    tabId: 'tab-1',
    dataView: dataViewWithTimefieldMock,
    appStateOverrides: { columns: ['tab-1-column'] },
    services,
  });
  const persistedTab2 = getPersistedTabMock({
    tabId: 'tab-2',
    dataView: dataViewWithNoTimefieldMock,
    appStateOverrides: { columns: ['tab-2-column'] },
    services,
  });
  const persistedTab3 = getPersistedTabMock({
    tabId: 'tab-3',
    dataView: dataViewWithTimefieldMock,
    services,
  });
  const persistedDiscoverSession = createDiscoverSessionMock({
    id: 'test-id',
    tabs: [persistedTab1, persistedTab2, persistedTab3],
  });

  await initializeTabs({ persistedDiscoverSession });
  await initializeSingleTab({ tabId: persistedTab1.id });
  await initializeSingleTab({ tabId: persistedTab2.id });
  await switchToTab({ tabId: persistedTab1.id });

  return {
    internalState,
    runtimeStateManager,
    searchSessionManager,
    services,
    persistedTab1,
    persistedTab2,
    persistedTab3,
    persistedDiscoverSession,
  };
};

describe('resetDiscoverSession', () => {
  it('should do nothing when there is no persisted session', async () => {
    const { internalState, initializeTabs } = getDiscoverInternalStateMock();
    const updateTabsSpy = jest.spyOn(tabsActions, 'updateTabs');

    await initializeTabs();

    expect(internalState.getState().persistedDiscoverSession).toBeUndefined();

    await internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap();

    expect(internalState.getState().persistedDiscoverSession).toBeUndefined();
    expect(updateTabsSpy).not.toHaveBeenCalled();
  });

  it('should preserve empty sort arrays when resetting initialized time-based tabs', async () => {
    const services = createDiscoverServicesMock();
    const { internalState, initializeTabs, initializeSingleTab } = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewWithTimefieldMock],
    });
    const persistedTab = {
      ...getPersistedTabMock({
        tabId: 'tab-1',
        dataView: dataViewWithTimefieldMock,
        appStateOverrides: { sort: [] },
        services,
      }),
      sort: [],
    };
    const persistedDiscoverSession = createDiscoverSessionMock({
      id: 'test-id',
      tabs: [persistedTab],
    });

    await initializeTabs({ persistedDiscoverSession });
    await initializeSingleTab({ tabId: persistedTab.id });

    expect(selectTab(internalState.getState(), persistedTab.id).appState.sort).toEqual([]);

    await internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap();

    expect(selectTab(internalState.getState(), persistedTab.id).appState.sort).toEqual([]);
  });

  it('should reset persisted tabs and mark unsaved tabs for refetch', async () => {
    const {
      internalState,
      runtimeStateManager,
      searchSessionManager,
      services,
      persistedTab1,
      persistedTab2,
      persistedTab3,
      persistedDiscoverSession,
    } = await setup();

    jest.mocked(services.data.search.searchSource.create).mockClear();
    const forgetTab = jest.spyOn(searchSessionManager, 'forgetTab');

    const tab1RuntimeState = selectTabRuntimeState(runtimeStateManager, persistedTab1.id);
    const tab2RuntimeState = selectTabRuntimeState(runtimeStateManager, persistedTab2.id);
    const tab3RuntimeState = selectTabRuntimeState(runtimeStateManager, persistedTab3.id);

    expect(tab3RuntimeState.dataStateContainer$.getValue()).toBeUndefined();

    const resetOnSavedSearchChangeSpy = jest.spyOn(
      internalStateSlice.actions,
      'resetOnSavedSearchChange'
    );

    markUnsavedTabs(internalState, [persistedTab2.id, persistedTab3.id]);

    await internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap();

    expect(internalState.getState().persistedDiscoverSession).toBe(persistedDiscoverSession);
    expect(internalState.getState().tabs.unsafeCurrentId).toBe(persistedTab1.id);

    expect(services.data.search.searchSource.create).toHaveBeenCalledTimes(2);
    expect(resetOnSavedSearchChangeSpy).toHaveBeenCalledWith({ tabId: persistedTab1.id });
    expect(resetOnSavedSearchChangeSpy).toHaveBeenCalledWith({ tabId: persistedTab2.id });
    expect(resetOnSavedSearchChangeSpy).toHaveBeenCalledWith({ tabId: persistedTab3.id });

    expect(tab3RuntimeState.dataStateContainer$.getValue()).toBeUndefined();

    const tab1 = selectTab(internalState.getState(), persistedTab1.id);
    const tab2 = selectTab(internalState.getState(), persistedTab2.id);
    const tab3 = selectTab(internalState.getState(), persistedTab3.id);

    expect(tab1.appState.columns).toEqual(persistedTab1.columns);
    expect(tab2.appState.columns).toEqual(persistedTab2.columns);

    expect(tab1.forceFetchOnSelect).toBe(false);
    expect(tab2.forceFetchOnSelect).toBe(true);
    expect(tab3.forceFetchOnSelect).toBe(true);
    expect(forgetTab.mock.calls).toEqual([[persistedTab2.id], [persistedTab3.id]]);

    expect(getTabDataView(tab1RuntimeState)).toBe(dataViewWithTimefieldMock);
    expect(getTabDataView(tab2RuntimeState)).toBe(dataViewWithNoTimefieldMock);
    expect(getTabDataView(tab3RuntimeState)).toBeUndefined();
  });

  it('should use provided discover session and next selected tab', async () => {
    const { internalState, searchSessionManager, persistedTab2, persistedDiscoverSession } =
      await setup();
    const forgetTab = jest.spyOn(searchSessionManager, 'forgetTab');

    markUnsavedTabs(internalState, [persistedTab2.id]);

    const updatedDiscoverSession = {
      ...persistedDiscoverSession,
      title: 'Updated title',
      tabs: cloneDeep(persistedDiscoverSession.tabs),
    };

    await internalState
      .dispatch(
        internalStateActions.resetDiscoverSession({
          updatedDiscoverSession,
          nextSelectedTabId: persistedTab2.id,
        })
      )
      .unwrap();

    expect(internalState.getState().persistedDiscoverSession).toBe(updatedDiscoverSession);
    expect(internalState.getState().tabs.unsafeCurrentId).toBe(persistedTab2.id);

    const refetchedTab = selectTab(internalState.getState(), persistedTab2.id);
    expect(refetchedTab.forceFetchOnSelect).toBe(false);
    expect(forgetTab).not.toHaveBeenCalled();
  });

  it('should invalidate every tab of the provided session when asked to', async () => {
    const {
      internalState,
      searchSessionManager,
      persistedTab1,
      persistedTab2,
      persistedTab3,
      persistedDiscoverSession,
    } = await setup();
    const forgetTab = jest.spyOn(searchSessionManager, 'forgetTab');

    // no tab has unsaved changes: the session changed on the server, e.g. after a restore
    markUnsavedTabs(internalState, []);

    await internalState
      .dispatch(
        internalStateActions.resetDiscoverSession({
          updatedDiscoverSession: {
            ...persistedDiscoverSession,
            tabs: cloneDeep(persistedDiscoverSession.tabs),
          },
          invalidateAllTabs: true,
        })
      )
      .unwrap();

    // the selected tab is already synced, the other ones refetch when selected
    expect(selectTab(internalState.getState(), persistedTab1.id).forceFetchOnSelect).toBe(false);
    expect(selectTab(internalState.getState(), persistedTab2.id).forceFetchOnSelect).toBe(true);
    expect(selectTab(internalState.getState(), persistedTab3.id).forceFetchOnSelect).toBe(true);
    expect(forgetTab.mock.calls).toEqual([
      [persistedTab1.id],
      [persistedTab2.id],
      [persistedTab3.id],
    ]);
  });

  it('should keep current tab runtime state available while replacing all session tabs', async () => {
    const { internalState, runtimeStateManager, persistedDiscoverSession } = await setup();

    const updatedDiscoverSession = {
      ...persistedDiscoverSession,
      id: 'copied-session-id',
      title: 'Copied session',
      tabs: cloneDeep(persistedDiscoverSession.tabs).map((tab, index) => ({
        ...tab,
        id: `copied-tab-${index + 1}`,
      })),
    };

    const observedTabIds: string[] = [];
    const unavailableRuntimeStateTabIds: string[] = [];
    const unsubscribe = internalState.subscribe(() => {
      const currentTabId = internalState.getState().tabs.unsafeCurrentId;
      const currentTabRuntimeState = selectTabRuntimeState(runtimeStateManager, currentTabId);

      observedTabIds.push(currentTabId);

      if (!currentTabRuntimeState) {
        unavailableRuntimeStateTabIds.push(currentTabId);
      }
    });

    try {
      await internalState
        .dispatch(
          internalStateActions.resetDiscoverSession({
            updatedDiscoverSession,
            nextSelectedTabId: updatedDiscoverSession.tabs[0].id,
          })
        )
        .unwrap();
    } finally {
      unsubscribe();
    }

    expect(observedTabIds.length).toBeGreaterThan(0);
    expect(observedTabIds).toContain(persistedDiscoverSession.tabs[0].id);
    expect(observedTabIds).toContain(updatedDiscoverSession.tabs[0].id);
    expect(unavailableRuntimeStateTabIds).toHaveLength(0);
    expect(internalState.getState().persistedDiscoverSession).toBe(updatedDiscoverSession);
    expect(internalState.getState().tabs.unsafeCurrentId).toBe(updatedDiscoverSession.tabs[0].id);
    expect(
      selectTabRuntimeState(runtimeStateManager, updatedDiscoverSession.tabs[0].id)
    ).toBeDefined();
  });

  it('should ask again for a replacement of a tab whose saved data view no longer exists', async () => {
    const services = createDiscoverServicesMock();
    const toolkit = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewWithTimefieldMock],
    });
    // The saved data view is not among the persisted ones, like a data view deleted after saving
    const persistedTab = getPersistedTabMock({ dataView: dataViewWithNoTimefieldMock, services });
    const savedDataSource = createDataViewDataSource({
      dataViewId: dataViewWithNoTimefieldMock.id!,
    });
    const hasUnsavedChanges = () =>
      selectHasUnsavedChanges(toolkit.internalState.getState(), {
        runtimeStateManager: toolkit.runtimeStateManager,
        services,
      }).hasUnsavedChanges;

    await toolkit.initializeTabs({
      persistedDiscoverSession: createDiscoverSessionMock({ id: 'test-id', tabs: [persistedTab] }),
    });
    await toolkit.initializeSingleTab({ tabId: persistedTab.id, skipWaitForDataFetching: true });
    await toolkit.initializeSingleTab({
      tabId: persistedTab.id,
      defaultUrlState: {
        dataSource: createDataViewDataSource({ dataViewId: dataViewWithTimefieldMock.id! }),
      },
    });
    expect(hasUnsavedChanges()).toBe(true);

    await toolkit.internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap();

    const tabRuntimeState = selectTabRuntimeState(toolkit.runtimeStateManager, persistedTab.id);
    expect(getTabDataView(tabRuntimeState)).toBeUndefined();
    expect(tabRuntimeState.dataStateContainer$.getValue()).toBeUndefined();
    expect(hasUnsavedChanges()).toBe(false);

    let tab = selectTab(toolkit.internalState.getState(), persistedTab.id);
    expect(tab.initializationState).toEqual({
      initializationStatus: TabInitializationStatus.NotStarted,
    });
    expect(tab.appState.dataSource).toEqual(savedDataSource);

    await toolkit.initializeSingleTab({ tabId: persistedTab.id, skipWaitForDataFetching: true });

    tab = selectTab(toolkit.internalState.getState(), persistedTab.id);
    expect(tab.initializationState).toEqual({
      initializationStatus: TabInitializationStatus.MissingDataView,
      missingDataViewId: dataViewWithNoTimefieldMock.id,
    });
  });

  it('should keep a tab with a replacement data view usable when resetting another tab fails', async () => {
    const services = createDiscoverServicesMock();
    const toolkit = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewWithTimefieldMock],
    });
    const missingDataViewTab = getPersistedTabMock({
      tabId: 'missing',
      dataView: dataViewWithNoTimefieldMock,
      services,
    });
    const otherTab = getPersistedTabMock({
      tabId: 'other',
      dataView: dataViewWithTimefieldMock,
      services,
    });

    await toolkit.initializeTabs({
      persistedDiscoverSession: createDiscoverSessionMock({
        id: 'test-id',
        tabs: [missingDataViewTab, otherTab],
      }),
    });
    await toolkit.initializeSingleTab({
      tabId: missingDataViewTab.id,
      skipWaitForDataFetching: true,
    });
    await toolkit.initializeSingleTab({
      tabId: missingDataViewTab.id,
      defaultUrlState: {
        dataSource: createDataViewDataSource({ dataViewId: dataViewWithTimefieldMock.id! }),
      },
    });
    await toolkit.initializeSingleTab({ tabId: otherTab.id });

    // The lookup of the other tab's data view fails while resetting
    const createSearchSource = services.data.search.searchSource.create;
    services.data.search.searchSource.create = jest.fn(async (fields) =>
      fields?.index === dataViewWithTimefieldMock.id
        ? Promise.reject(new Error('lookup failed'))
        : createSearchSource(fields)
    );

    await expect(
      toolkit.internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap()
    ).rejects.toHaveProperty('message', 'lookup failed');

    const tabRuntimeState = selectTabRuntimeState(
      toolkit.runtimeStateManager,
      missingDataViewTab.id
    );
    expect(getTabDataView(tabRuntimeState)).toBe(dataViewWithTimefieldMock);
    expect(tabRuntimeState.dataStateContainer$.getValue()).toBeDefined();
    expect(
      selectTab(toolkit.internalState.getState(), missingDataViewTab.id).initializationState
    ).toEqual({ initializationStatus: TabInitializationStatus.Complete });
  });

  it('resolves an ES|QL tab with its control variables', async () => {
    const services = createDiscoverServicesMock();
    const toolkit = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewWithTimefieldMock],
    });
    const persistedTab = getPersistedTabMock({
      dataView: dataViewWithTimefieldMock,
      services,
      appStateOverrides: {
        query: { esql: 'FROM logs-* | WHERE host == ?foo' },
        dataSource: { type: DataSourceType.Esql },
      },
      attributesOverrides: { controlGroupState: mockControlState },
    });
    const resolveSpy = jest
      .spyOn(resolveEsqlSourceModule, 'resolveEsqlSource')
      .mockResolvedValue(await createResolvedMockEsqlSource());

    await toolkit.initializeTabs({
      persistedDiscoverSession: createDiscoverSessionMock({ id: 'test-id', tabs: [persistedTab] }),
    });
    await toolkit.initializeSingleTab({ tabId: persistedTab.id, skipWaitForDataFetching: true });
    resolveSpy.mockClear();

    await toolkit.internalState.dispatch(internalStateActions.resetDiscoverSession()).unwrap();

    expect(resolveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        esql: 'FROM logs-* | WHERE host == ?foo',
        esqlVariables: [{ key: 'foo', type: 'values', value: 'bar' }],
      })
    );
    resolveSpy.mockRestore();
  });
});
