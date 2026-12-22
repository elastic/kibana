/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, Subject } from 'rxjs';
import { waitFor } from '@testing-library/react';
import { buildDataTableRecord, SEARCH_ON_PAGE_LOAD_SETTING } from '@kbn/discover-utils';
import { dataViewMock, esHitsMockWithSort } from '@kbn/discover-utils/src/__mocks__';
import type { IDslPagination } from '@kbn/search-types';
import { createResolvedMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { createDiscoverServicesMock, discoverServiceMock } from '../../../__mocks__/services';
import { FetchStatus } from '../../types';
import type { DataDocuments$ } from './discover_data_state_container';
import {
  getDiscoverInternalStateMock,
  getDiscoverStateMock,
  initializeDataStateInDiscoverStateMock,
} from '../../../__mocks__/discover_state.mock';
import { fetchDocuments } from '../data_fetching/fetch_documents';
import { fetchEsql } from '../data_fetching/fetch_esql';
import {
  DEFAULT_TAB_STATE,
  createTabItem,
  internalStateActions,
  selectAllTabs,
  selectDataSourceProfileId,
  getTabDataView,
  selectTabRuntimeState,
} from './redux';
import { PROFILE_STATE_URL_KEY } from '../../../../common/constants';
import { TEST_PROFILE_STATE_DEF } from '../../../context_awareness/__mocks__/profile_state';
import * as resolveEsqlSourceModule from '../data_fetching/resolve_esql_source';
import { ScopedDiscoverEBTManager } from '../../../ebt_manager/scoped_discover_ebt_manager';

jest.mock('../data_fetching/fetch_documents', () => ({
  fetchDocuments: jest.fn().mockResolvedValue({ records: [] }),
}));

jest.mock('../data_fetching/fetch_esql', () => ({
  fetchEsql: jest.fn().mockResolvedValue({ records: [] }),
}));

jest.mock('@kbn/ebt-tools', () => ({
  reportPerformanceMetricEvent: jest.fn(),
}));

const mockFetchDocuments = jest.mocked(fetchDocuments);
const mockFetchEsql = jest.mocked(fetchEsql);

describe('test getDataStateContainer', () => {
  let trackQueryPerformanceEvent: jest.SpiedFunction<
    ScopedDiscoverEBTManager['trackQueryPerformanceEvent']
  >;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchDocuments.mockResolvedValue({ records: [] });
    trackQueryPerformanceEvent = jest.spyOn(
      ScopedDiscoverEBTManager.prototype,
      'trackQueryPerformanceEvent'
    );
  });

  afterEach(() => {
    trackQueryPerformanceEvent.mockRestore();
  });

  test('return is valid', async () => {
    const stateContainer = getDiscoverStateMock({ isTimeBased: true });
    const dataState = initializeDataStateInDiscoverStateMock(stateContainer);

    expect(dataState.refetch$).toBeInstanceOf(Subject);
    expect(dataState.data$.main$.getValue().fetchStatus).toBe(FetchStatus.LOADING);
    expect(dataState.data$.documents$.getValue().fetchStatus).toBe(FetchStatus.LOADING);
    expect(dataState.data$.totalHits$.getValue().fetchStatus).toBe(FetchStatus.LOADING);
  });

  describe('replay cache', () => {
    const cachedTimeRange = {
      from: '2021-08-31T20:00:00.000Z',
      to: '2021-08-31T21:00:00.000Z',
      mode: 'absolute' as const,
    };
    const cachedReplay = {
      hit: true as const,
      sessionId: 'cached-session',
      timeRange: cachedTimeRange,
      lastFetched: '2021-08-31T21:00:00.000Z',
    };

    const setup = async () => {
      const toolkit = getDiscoverInternalStateMock({ persistedDataViews: [dataViewMock] });
      await toolkit.initializeTabs();
      const tabId = toolkit.getCurrentTab().id;
      const { replayCache, search, query } = toolkit.services.data;
      jest.mocked(search.session.start).mockReturnValue('new-session');
      jest.mocked(replayCache.get).mockReturnValue(cachedReplay);

      return { toolkit, tabId, query };
    };

    test('initial fetch replays the cached session and time range', async () => {
      const { toolkit, tabId } = await setup();

      await toolkit.initializeSingleTab({ tabId });

      expect(toolkit.getCurrentTab().dataRequestParams).toMatchObject({
        searchSessionId: 'cached-session',
        timeRangeAbsolute: cachedTimeRange,
        replayCacheLastFetched: cachedReplay.lastFetched,
      });
    });

    test('refresh after a replay starts a new session with the current time range', async () => {
      const { toolkit, tabId, query } = await setup();
      const { dataStateContainer } = await toolkit.initializeSingleTab({ tabId });

      dataStateContainer.fetch();

      await waitFor(() =>
        expect(toolkit.getCurrentTab().dataRequestParams).toMatchObject({
          searchSessionId: 'new-session',
          timeRangeAbsolute: query.timefilter.timefilter.getAbsoluteTime(),
          replayCacheLastFetched: undefined,
        })
      );
    });

    test('marks replayed loads on the performance events and still reports a later refresh', async () => {
      const { toolkit, tabId } = await setup();
      const reportedEvents: Array<{ eventName: string; isReplayedLoad?: boolean }> = [];
      trackQueryPerformanceEvent.mockImplementation(({ eventName }) => ({
        reportEvent: ({ isReplayedLoad }) => {
          reportedEvents.push({ eventName, isReplayedLoad });
        },
      }));
      const { dataStateContainer } = await toolkit.initializeSingleTab({ tabId });
      await waitFor(() =>
        expect(dataStateContainer.data$.main$.getValue().fetchStatus).toBe(FetchStatus.COMPLETE)
      );

      dataStateContainer.fetch();
      await waitFor(() =>
        expect(reportedEvents).toContainEqual({
          eventName: 'discoverFetchAll',
          isReplayedLoad: false,
        })
      );

      expect(reportedEvents).toEqual([
        { eventName: 'discoverFetchAllRequestsOnly', isReplayedLoad: true },
        { eventName: 'discoverFetchAll', isReplayedLoad: true },
        { eventName: 'discoverFetchAllRequestsOnly', isReplayedLoad: false },
        { eventName: 'discoverFetchAll', isReplayedLoad: false },
      ]);
    });
  });

  test('completes the load after Cancel', async () => {
    const toolkit = getDiscoverInternalStateMock();
    await toolkit.initializeTabs();
    const tabId = toolkit.getCurrentTab().id;
    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({ tabId, appState: { query: { esql: 'FROM logs' } } })
    );

    const response = Promise.withResolvers<Awaited<ReturnType<typeof fetchEsql>>>();
    mockFetchEsql.mockReturnValueOnce(response.promise);
    const { dataStateContainer } = await toolkit.initializeSingleTab({
      tabId,
      skipWaitForDataFetching: true,
    });
    await waitFor(() => expect(mockFetchEsql).toHaveBeenCalled());

    dataStateContainer.cancel();
    response.reject(new Error('The query was canceled'));
    await waitFor(() =>
      expect(dataStateContainer.data$.main$.getValue().fetchStatus).toBe(FetchStatus.COMPLETE)
    );
  });

  test('fetch clears skipInitialFetch so later query switches do not return to the empty state', async () => {
    const stateContainer = getDiscoverStateMock({ isTimeBased: true });
    const tabId = stateContainer.getCurrentTab().id;

    stateContainer.internalState.dispatch(
      internalStateActions.setSkipInitialFetch({ tabId, skipInitialFetch: true })
    );
    expect(stateContainer.getCurrentTab().skipInitialFetch).toBe(true);

    const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
    await dataState.fetch();

    expect(stateContainer.getCurrentTab().skipInitialFetch).toBe(false);
  });

  test('fetch does not run or clear skipInitialFetch for an empty ES|QL query', async () => {
    const toolkit = getDiscoverInternalStateMock();
    await toolkit.initializeTabs();
    const tabId = toolkit.getCurrentTab().id;

    toolkit.internalState.dispatch(
      toolkit.injectCurrentTab(internalStateActions.updateAppState)({
        appState: { query: { esql: '' } },
      })
    );
    toolkit.internalState.dispatch(
      toolkit.injectCurrentTab(internalStateActions.setSkipInitialFetch)({
        skipInitialFetch: true,
      })
    );

    const { dataStateContainer } = await toolkit.initializeSingleTab({
      tabId,
      skipWaitForDataFetching: true,
    });
    await dataStateContainer.fetch();

    expect(toolkit.getCurrentTab().skipInitialFetch).toBe(true);
    expect(mockFetchEsql).not.toHaveBeenCalled();
    expect(mockFetchDocuments).not.toHaveBeenCalled();
  });

  test.each([
    ['fetches', true, 1],
    ['does not fetch', false, 0],
  ])(
    'a new tab %s on init with search on page load disabled when forceInitialFetch is %s',
    async (_, forceInitialFetch, fetchCount) => {
      const services = createDiscoverServicesMock();
      const getUiSetting = (services.uiSettings.get as jest.Mock).getMockImplementation();
      (services.uiSettings.get as jest.Mock).mockImplementation((key: string) =>
        key === SEARCH_ON_PAGE_LOAD_SETTING ? false : getUiSetting?.(key)
      );
      const toolkit = getDiscoverInternalStateMock({ services });
      await toolkit.initializeTabs();
      await toolkit.internalState.dispatch(
        internalStateActions.openInNewTab({
          appState: { query: { esql: 'FROM logs' } },
          forceInitialFetch,
        })
      );

      await toolkit.initializeSingleTab({
        tabId: toolkit.getCurrentTab().id,
        skipWaitForDataFetching: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(mockFetchEsql).toHaveBeenCalledTimes(fetchCount);
      expect(toolkit.getCurrentTab().forceInitialFetch).toBeFalsy();
    }
  );

  test('timefilter-triggered refetch does not search an empty ES|QL query', async () => {
    const toolkit = getDiscoverInternalStateMock();
    await toolkit.initializeTabs();
    const tabId = toolkit.getCurrentTab().id;

    toolkit.internalState.dispatch(
      toolkit.injectCurrentTab(internalStateActions.updateAppState)({
        appState: { query: { esql: '' } },
      })
    );

    jest.spyOn(toolkit.searchSessionManager, 'getNextSearchSessionId');

    const { dataStateContainer } = await toolkit.initializeSingleTab({
      tabId,
      skipWaitForDataFetching: true,
    });
    expect(dataStateContainer.data$.main$.getValue().fetchStatus).toBe(FetchStatus.UNINITIALIZED);

    const unsubscribe = dataStateContainer.subscribe();
    dataStateContainer.refetch$.next(undefined);

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(toolkit.searchSessionManager.getNextSearchSessionId).not.toHaveBeenCalled();
    expect(mockFetchEsql).not.toHaveBeenCalled();
    expect(mockFetchDocuments).not.toHaveBeenCalled();
    expect(dataStateContainer.data$.main$.getValue().fetchStatus).toBe(FetchStatus.UNINITIALIZED);

    unsubscribe();
  });

  test('refetch$ triggers a search', async () => {
    const stateContainer = getDiscoverStateMock({ isTimeBased: true });
    jest.spyOn(stateContainer.searchSessionManager, 'getNextSearchSessionId');
    expect(
      stateContainer.searchSessionManager.getNextSearchSessionId as jest.Mock
    ).not.toHaveBeenCalled();

    discoverServiceMock.data.query.timefilter.timefilter.getTime = jest.fn(() => {
      return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
    });

    const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
    const unsubscribe = dataState.subscribe();
    const { scopedProfilesManager$ } = selectTabRuntimeState(
      stateContainer.runtimeStateManager,
      stateContainer.getCurrentTab().id
    );
    const resolveDataSourceProfileSpy = jest.spyOn(
      scopedProfilesManager$.getValue(),
      'resolveDataSourceProfile'
    );

    expect(resolveDataSourceProfileSpy).not.toHaveBeenCalled();
    expect(dataState.data$.totalHits$.value.result).toBe(undefined);
    expect(dataState.data$.documents$.value.result).toEqual(undefined);

    dataState.refetch$.next(undefined);
    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe('complete');
    });

    expect(resolveDataSourceProfileSpy).toHaveBeenCalledTimes(1);
    expect(resolveDataSourceProfileSpy).toHaveBeenCalledWith(
      {
        dataSource: stateContainer.getCurrentTab().appState.dataSource,
        dataView: getTabDataView(
          selectTabRuntimeState(
            stateContainer.runtimeStateManager,
            stateContainer.getCurrentTab().id
          )
        ),
        query: stateContainer.getCurrentTab().appState.query,
      },
      expect.any(Function)
    );
    expect(dataState.data$.totalHits$.value.result).toBe(0);
    expect(dataState.data$.documents$.value.result).toEqual([]);

    // gets a new search session id
    expect(
      stateContainer.searchSessionManager.getNextSearchSessionId as jest.Mock
    ).toHaveBeenCalled();

    unsubscribe();
  });

  test('fetches with the EsqlSource set on the tab without resolving it again', async () => {
    const services = createDiscoverServicesMock();
    const stateContainer = getDiscoverStateMock({ isTimeBased: true, services });
    const { esqlSource } = await createResolvedMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
    stateContainer.internalState.dispatch(
      stateContainer.injectCurrentTab(internalStateActions.setDataSource)({
        dataSource: esqlSource,
      })
    );
    const { currentDataSource$ } = selectTabRuntimeState(
      stateContainer.runtimeStateManager,
      stateContainer.getCurrentTab().id
    );

    const resolveSpy = jest.spyOn(resolveEsqlSourceModule, 'resolveEsqlSource');
    services.data.query.timefilter.timefilter.getTime = jest.fn(() => {
      return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
    });
    const dataState = initializeDataStateInDiscoverStateMock(stateContainer, services);
    const unsubscribe = dataState.subscribe();

    dataState.refetch$.next(undefined);
    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe('complete');
    });

    expect(currentDataSource$.getValue()).toBe(esqlSource);
    expect(resolveSpy).not.toHaveBeenCalled();

    unsubscribe();
    resolveSpy.mockRestore();
  });

  test('publishes the fetched EsqlSource with its empty columns as the tab source', async () => {
    const services = createDiscoverServicesMock();
    const stateContainer = getDiscoverStateMock({ isTimeBased: true, services });
    const { esqlSource } = await createResolvedMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
    stateContainer.internalState.dispatch(
      stateContainer.injectCurrentTab(internalStateActions.setDataSource)({
        dataSource: esqlSource,
      })
    );
    const { currentDataSource$ } = selectTabRuntimeState(
      stateContainer.runtimeStateManager,
      stateContainer.getCurrentTab().id
    );
    const fetchedSource = esqlSource.withColumns([
      { id: 'host', name: 'host', meta: { type: 'string' }, isNull: false },
      { id: 'empty', name: 'empty', meta: { type: 'string' }, isNull: true },
    ]);
    mockFetchEsql.mockResolvedValueOnce({ records: [], dataSource: fetchedSource });
    stateContainer.internalState.dispatch(
      internalStateActions.updateAppState({
        tabId: stateContainer.getCurrentTab().id,
        appState: { query: { esql: 'FROM logs-*' } },
      })
    );

    services.data.query.timefilter.timefilter.getTime = jest.fn(() => {
      return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
    });
    const dataState = initializeDataStateInDiscoverStateMock(stateContainer, services);
    const unsubscribe = dataState.subscribe();

    dataState.refetch$.next(undefined);
    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe('complete');
    });

    expect(mockFetchEsql).toHaveBeenCalled();
    expect(currentDataSource$.getValue()).toBe(fetchedSource);

    unsubscribe();
  });

  test('publishes the fetched EsqlSource even when the profile defaults were reset during the fetch', async () => {
    const services = createDiscoverServicesMock();
    const stateContainer = getDiscoverStateMock({ isTimeBased: true, services });
    const { esqlSource } = await createResolvedMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
    stateContainer.internalState.dispatch(
      stateContainer.injectCurrentTab(internalStateActions.setDataSource)({
        dataSource: esqlSource,
      })
    );
    const { currentDataSource$ } = selectTabRuntimeState(
      stateContainer.runtimeStateManager,
      stateContainer.getCurrentTab().id
    );
    const fetchedSource = esqlSource.withColumns([
      { id: 'empty', name: 'empty', meta: { type: 'string' }, isNull: true },
    ]);
    mockFetchEsql.mockImplementationOnce(async () => {
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(
          internalStateActions.setProfileAppStateDefaultFieldsToReset
        )({ fieldsToReset: 'none' })
      );
      return { records: [], dataSource: fetchedSource };
    });
    stateContainer.internalState.dispatch(
      internalStateActions.updateAppState({
        tabId: stateContainer.getCurrentTab().id,
        appState: { query: { esql: 'FROM logs-*' } },
      })
    );

    services.data.query.timefilter.timefilter.getTime = jest.fn(() => {
      return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
    });
    const dataState = initializeDataStateInDiscoverStateMock(stateContainer, services);
    const unsubscribe = dataState.subscribe();

    dataState.refetch$.next(undefined);
    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe('complete');
    });

    expect(currentDataSource$.getValue()).toBe(fetchedSource);

    unsubscribe();
  });

  test('does not reset warning callout dismiss on fetch more', async () => {
    const records = esHitsMockWithSort.map((hit) => buildDataTableRecord(hit, dataViewMock));

    const toolkit = getDiscoverInternalStateMock();
    await toolkit.initializeTabs();
    const { dataStateContainer } = await toolkit.initializeSingleTab({
      tabId: toolkit.getCurrentTab().id,
    });

    dataStateContainer.data$.documents$.next({
      fetchStatus: FetchStatus.COMPLETE,
      result: records.slice(0, 2),
      pagination: {
        hasNextPage: () => true,
        nextPage: jest.fn().mockResolvedValue({
          rawResponse: { hits: { hits: esHitsMockWithSort.slice(2) } },
          pagination: { hasNextPage: () => false, nextPage: jest.fn() } as IDslPagination<true>,
        }),
      },
    });
    toolkit.internalState.dispatch(
      toolkit.injectCurrentTab(internalStateActions.setIsWarningCalloutDismissed)({
        isWarningCalloutDismissed: true,
      })
    );

    dataStateContainer.refetch$.next('fetch_more');

    await waitFor(() => {
      expect(dataStateContainer.data$.documents$.value.result).toEqual(records);
    });
    expect(toolkit.getCurrentTab().isWarningCalloutDismissed).toBe(true);
  });

  test('resets warning callout dismiss when a new fetch completes', async () => {
    const toolkit = getDiscoverInternalStateMock();
    await toolkit.initializeTabs();
    const { dataStateContainer } = await toolkit.initializeSingleTab({
      tabId: toolkit.getCurrentTab().id,
    });

    toolkit.internalState.dispatch(
      toolkit.injectCurrentTab(internalStateActions.setIsWarningCalloutDismissed)({
        isWarningCalloutDismissed: true,
      })
    );
    dataStateContainer.refetch$.next(undefined);

    await waitFor(() => {
      expect(toolkit.getCurrentTab().isWarningCalloutDismissed).toBe(false);
    });
  });

  test('refetch$ clears stale profile URL state when the resolved profile has no URL state', async () => {
    const services = createDiscoverServicesMock();
    services.profileStateRegistry.registerDefinition(TEST_PROFILE_STATE_DEF);
    const toolkit = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewMock],
    });

    await toolkit.initializeTabs();

    const tabId = toolkit.getCurrentTab().id;

    await toolkit.stateStorageContainer.set(PROFILE_STATE_URL_KEY, {
      [TEST_PROFILE_STATE_DEF.key]: {
        urlValue: 'staleUrl',
      },
    });

    const scopedProfilesManager = selectTabRuntimeState(
      toolkit.runtimeStateManager,
      tabId
    ).scopedProfilesManager$.getValue();
    const contexts = scopedProfilesManager.getContexts();

    jest.spyOn(scopedProfilesManager, 'getContexts').mockReturnValue({
      ...contexts,
      dataSourceContext: {
        ...contexts.dataSourceContext,
        profileState: undefined,
      },
    });

    const setUrlStateSpy = jest.spyOn(toolkit.stateStorageContainer, 'set');

    await toolkit.initializeSingleTab({ tabId });

    expect(setUrlStateSpy).toHaveBeenCalledWith(PROFILE_STATE_URL_KEY, undefined, {
      replace: true,
    });
    expect(toolkit.stateStorageContainer.get(PROFILE_STATE_URL_KEY)).toBeNull();
  });

  test('refetch$ does not reconcile profile URL state after switching tabs', async () => {
    const services = createDiscoverServicesMock();
    services.profileStateRegistry.registerDefinition(TEST_PROFILE_STATE_DEF);
    const toolkit = getDiscoverInternalStateMock({
      services,
      persistedDataViews: [dataViewMock],
    });

    await toolkit.initializeTabs();

    const firstTabId = toolkit.getCurrentTab().id;
    const resolveProfileDeferred = Promise.withResolvers<{
      didProfileChange: boolean;
      isFirstResolution: boolean;
    }>();
    const scopedProfilesManager = selectTabRuntimeState(
      toolkit.runtimeStateManager,
      firstTabId
    ).scopedProfilesManager$.getValue();

    jest
      .spyOn(scopedProfilesManager, 'resolveDataSourceProfile')
      .mockReturnValue(resolveProfileDeferred.promise);

    await toolkit.initializeSingleTab({ tabId: firstTabId, skipWaitForDataFetching: true });

    await waitFor(() => {
      expect(scopedProfilesManager.resolveDataSourceProfile).toHaveBeenCalled();
    });

    const secondTabProfileUrlState = {
      [TEST_PROFILE_STATE_DEF.key]: {
        urlValue: 'secondTabUrl',
      },
    };
    const secondTab = {
      ...DEFAULT_TAB_STATE,
      ...createTabItem(selectAllTabs(toolkit.internalState.getState())),
      id: 'second-tab',
      profileState: {
        [TEST_PROFILE_STATE_DEF.key]: {
          ...TEST_PROFILE_STATE_DEF.defaultState,
          urlValue: 'secondTabUrl',
        },
      },
    };

    await toolkit.addNewTab({ tab: secondTab });
    await toolkit.stateStorageContainer.set(PROFILE_STATE_URL_KEY, secondTabProfileUrlState, {
      replace: true,
    });

    const setUrlStateSpy = jest.spyOn(toolkit.stateStorageContainer, 'set');

    resolveProfileDeferred.resolve({ didProfileChange: false, isFirstResolution: true });
    await toolkit.waitForDataFetching({ tabId: firstTabId });

    expect(setUrlStateSpy.mock.calls.filter(([key]) => key === PROFILE_STATE_URL_KEY)).toEqual([]);
    expect(toolkit.stateStorageContainer.get(PROFILE_STATE_URL_KEY)).toEqual(
      secondTabProfileUrlState
    );
  });

  test('reset sets back to initial state', async () => {
    const stateContainer = getDiscoverStateMock({ isTimeBased: true });

    discoverServiceMock.data.query.timefilter.timefilter.getTime = jest.fn(() => {
      return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
    });

    const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
    const unsubscribe = dataState.subscribe();

    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.LOADING);
    });

    dataState.refetch$.next(undefined);

    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.COMPLETE);
    });
    dataState.reset();
    await waitFor(() => {
      expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.LOADING);
    });
    unsubscribe();
  });

  test('refetch$ accepts "fetch_more" signal', (done) => {
    const records = esHitsMockWithSort.map((hit) => buildDataTableRecord(hit, dataViewMock));
    const initialRecords = [records[0], records[1]];
    const moreRecords = [records[2], records[3]];
    const moreHits = [esHitsMockWithSort[2], esHitsMockWithSort[3]];

    mockFetchDocuments.mockResolvedValue({ records: moreRecords });

    const mockPagination: IDslPagination = {
      hasNextPage: () => true,
      nextPage: jest.fn().mockResolvedValue({
        rawResponse: {
          hits: {
            hits: moreHits,
          },
        },
        pagination: {
          hasNextPage: () => false,
          nextPage: jest.fn(),
        } as IDslPagination<true>,
      }),
    };

    const stateContainer = getDiscoverStateMock({ isTimeBased: true });
    const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
    dataState.data$.documents$ = new BehaviorSubject({
      fetchStatus: FetchStatus.COMPLETE,
      result: initialRecords,
      pagination: mockPagination,
    }) as DataDocuments$;

    const unsubscribe = dataState.subscribe();
    const { scopedProfilesManager$ } = selectTabRuntimeState(
      stateContainer.runtimeStateManager,
      stateContainer.getCurrentTab().id
    );
    const resolveDataSourceProfileSpy = jest.spyOn(
      scopedProfilesManager$.getValue(),
      'resolveDataSourceProfile'
    );

    expect(resolveDataSourceProfileSpy).not.toHaveBeenCalled();
    expect(dataState.data$.documents$.value.result).toEqual(initialRecords);

    let hasLoadingMoreStarted = false;

    dataState.data$.documents$.subscribe((value) => {
      if (value.fetchStatus === FetchStatus.LOADING_MORE) {
        hasLoadingMoreStarted = true;
        return;
      }

      if (hasLoadingMoreStarted && value.fetchStatus === FetchStatus.COMPLETE) {
        expect(resolveDataSourceProfileSpy).not.toHaveBeenCalled();
        expect(value.result).toEqual([...initialRecords, ...moreRecords]);
        unsubscribe();
        done();
      }
    });

    dataState.refetch$.next('fetch_more');
  });

  describe('inspector reset behavior', () => {
    test('inspectorAdapters.requests.reset is called on regular refetch', async () => {
      mockFetchDocuments.mockResolvedValue({ records: [] });

      const stateContainer = getDiscoverStateMock({ isTimeBased: true });
      discoverServiceMock.data.query.timefilter.timefilter.getTime = jest.fn(() => {
        return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
      });

      const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
      const resetSpy = jest.spyOn(dataState.inspectorAdapters.requests, 'reset');

      const unsubscribe = dataState.subscribe();
      resetSpy.mockClear();

      dataState.refetch$.next(undefined);

      await waitFor(() => {
        expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.COMPLETE);
      });

      expect(resetSpy).toHaveBeenCalled();
      unsubscribe();
    });

    test('inspectorAdapters.requests.reset is called on reset refetch', async () => {
      mockFetchDocuments.mockResolvedValue({ records: [] });

      const stateContainer = getDiscoverStateMock({ isTimeBased: true });
      discoverServiceMock.data.query.timefilter.timefilter.getTime = jest.fn(() => {
        return { from: '2021-05-01T20:00:00Z', to: '2021-05-02T20:00:00Z' };
      });

      const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
      const resetSpy = jest.spyOn(dataState.inspectorAdapters.requests, 'reset');

      const unsubscribe = dataState.subscribe();
      resetSpy.mockClear();

      dataState.refetch$.next('reset');

      await waitFor(() => {
        expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.COMPLETE);
      });

      expect(resetSpy).toHaveBeenCalled();
      unsubscribe();
    });

    test('inspectorAdapters.requests.reset is NOT called on fetch_more', async () => {
      const records = esHitsMockWithSort.map((hit) => buildDataTableRecord(hit, dataViewMock));
      const initialRecords = [records[0], records[1]];

      const stateContainer = getDiscoverStateMock({ isTimeBased: true });
      const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
      dataState.data$.documents$ = new BehaviorSubject({
        fetchStatus: FetchStatus.COMPLETE,
        result: initialRecords,
      }) as DataDocuments$;

      const resetSpy = jest.spyOn(dataState.inspectorAdapters.requests, 'reset');

      const unsubscribe = dataState.subscribe();
      resetSpy.mockClear();

      // Trigger fetch_more - the inspector reset happens in tap() before the fetch starts
      dataState.refetch$.next('fetch_more');

      // Wait a tick for the tap() operator to execute
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(resetSpy).not.toHaveBeenCalled();
      unsubscribe();
    });
  });

  describe('profile app state defaults', () => {
    it('should populate snapshotsByProfileId when the data source profile changes', async () => {
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      const tabId = toolkit.getCurrentTab().id;
      await toolkit.initializeSingleTab({
        tabId,
        skipWaitForDataFetching: true,
      });

      const fetchDocumentsDeferred = Promise.withResolvers<{ records: never[] }>();

      mockFetchDocuments.mockImplementation(() => fetchDocumentsDeferred.promise);

      const { scopedProfilesManager$ } = selectTabRuntimeState(toolkit.runtimeStateManager, tabId);
      const previousProfileId = selectDataSourceProfileId(toolkit.runtimeStateManager, tabId);

      jest
        .spyOn(scopedProfilesManager$.getValue(), 'resolveDataSourceProfile')
        .mockResolvedValue({ didProfileChange: true, isFirstResolution: true });

      toolkit.internalState.dispatch(
        internalStateActions.assignNextDataView({
          tabId,
          dataView: dataViewMock,
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: {
            columns: ['custom_column'],
            rowHeight: 5,
            breakdownField: 'extension',
            hideChart: true,
          },
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.setProfileAppStateDefaultFieldsToReset({
          tabId,
          fieldsToReset: ['columns', 'rowHeight'],
        })
      );

      await waitFor(() => {
        const currentTab = toolkit.getCurrentTab();

        expect(currentTab.profileAppStateDefaults.fieldsToReset).toEqual(['columns', 'rowHeight']);
        expect(currentTab.profileAppStateDefaults.snapshotsByProfileId[previousProfileId]).toEqual({
          columns: ['custom_column'],
          rowHeight: 5,
          breakdownField: 'extension',
          hideChart: true,
        });
      });

      fetchDocumentsDeferred.resolve({ records: [] });
    });

    it('should restore previous state without applying profile app state defaults for a previously resolved profile', async () => {
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      const tabId = toolkit.getCurrentTab().id;
      await toolkit.initializeSingleTab({
        tabId,
        skipWaitForDataFetching: true,
      });

      const fetchDocumentsDeferred = Promise.withResolvers<{ records: never[] }>();

      mockFetchDocuments.mockImplementation(() => fetchDocumentsDeferred.promise);

      const { scopedProfilesManager$ } = selectTabRuntimeState(toolkit.runtimeStateManager, tabId);
      const scopedProfilesManager = scopedProfilesManager$.getValue();
      const initialContexts = scopedProfilesManager.getContexts();
      const incomingProfileId = 'incoming-profile-id';
      const incomingContexts = {
        ...initialContexts,
        dataSourceContext: {
          ...initialContexts.dataSourceContext,
          profileId: incomingProfileId,
        },
      };
      let currentContexts = initialContexts;
      jest.spyOn(scopedProfilesManager, 'getContexts').mockImplementation(() => currentContexts);

      jest.spyOn(scopedProfilesManager, 'resolveDataSourceProfile').mockImplementation(async () => {
        currentContexts = incomingContexts;

        return { didProfileChange: true, isFirstResolution: false };
      });

      toolkit.internalState.dispatch(
        internalStateActions.assignNextDataView({
          tabId,
          dataView: dataViewMock,
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: {
            columns: ['custom_column'],
            rowHeight: 5,
            breakdownField: 'custom_breakdown',
            hideChart: false,
          },
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.setProfileAppStateDefaultFieldsToReset({
          tabId,
          fieldsToReset: ['columns', 'rowHeight', 'breakdownField', 'hideChart'],
        })
      );

      currentContexts = incomingContexts;
      toolkit.internalState.dispatch(
        internalStateActions.setAppState({
          tabId,
          appState: {
            ...toolkit.getCurrentTab().appState,
            columns: ['restored_column'],
            rowHeight: 2,
            breakdownField: 'restored_breakdown',
            hideChart: false,
          },
        })
      );

      currentContexts = initialContexts;
      toolkit.internalState.dispatch(
        internalStateActions.setAppState({
          tabId,
          appState: {
            ...toolkit.getCurrentTab().appState,
            columns: ['custom_column'],
            rowHeight: 5,
          },
        })
      );

      currentContexts = incomingContexts;

      const expectRestoredState = () => {
        expect(toolkit.getCurrentTab().appState.columns).toEqual(['restored_column']);
        expect(toolkit.getCurrentTab().appState.rowHeight).toBe(2);
        expect(toolkit.getCurrentTab().appState.breakdownField).toBe('restored_breakdown');
        expect(toolkit.getCurrentTab().appState.hideChart).toBe(false);
      };

      await waitFor(() => {
        expectRestoredState();
      });

      fetchDocumentsDeferred.resolve({ records: [] });

      await waitFor(() => {
        expectRestoredState();
      });
    });

    it('should restore previous profile app state snapshot on a profile switch even when fieldsToReset has been cleared to "none"', async () => {
      // Returning to a previously-visited profile must restore its saved
      // snapshot even when the reset flag was already cleared to 'none' by an earlier fetch.
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      const tabId = toolkit.getCurrentTab().id;
      await toolkit.initializeSingleTab({
        tabId,
        skipWaitForDataFetching: true,
      });

      const fetchDocumentsDeferred = Promise.withResolvers<{ records: never[] }>();

      mockFetchDocuments.mockImplementation(() => fetchDocumentsDeferred.promise);

      const { scopedProfilesManager$ } = selectTabRuntimeState(toolkit.runtimeStateManager, tabId);
      const scopedProfilesManager = scopedProfilesManager$.getValue();
      const initialContexts = scopedProfilesManager.getContexts();
      const incomingProfileId = 'incoming-profile-id';
      const incomingContexts = {
        ...initialContexts,
        dataSourceContext: {
          ...initialContexts.dataSourceContext,
          profileId: incomingProfileId,
        },
      };
      let currentContexts = initialContexts;
      jest.spyOn(scopedProfilesManager, 'getContexts').mockImplementation(() => currentContexts);

      jest.spyOn(scopedProfilesManager, 'resolveDataSourceProfile').mockImplementation(async () => {
        currentContexts = incomingContexts;

        return { didProfileChange: true, isFirstResolution: false };
      });

      toolkit.internalState.dispatch(
        internalStateActions.assignNextDataView({
          tabId,
          dataView: dataViewMock,
        })
      );

      // Capture a snapshot for the incoming profile (chart visible, table hidden)
      currentContexts = incomingContexts;
      toolkit.internalState.dispatch(
        internalStateActions.setAppState({
          tabId,
          appState: {
            ...toolkit.getCurrentTab().appState,
            columns: ['restored_column'],
            rowHeight: 2,
            breakdownField: 'restored_breakdown',
            hideChart: false,
            hideTable: true,
          },
        })
      );

      // Switch back to the initial profile (chart hidden, table visible)
      currentContexts = initialContexts;
      toolkit.internalState.dispatch(
        internalStateActions.setAppState({
          tabId,
          appState: {
            ...toolkit.getCurrentTab().appState,
            columns: ['custom_column'],
            rowHeight: 5,
            hideChart: true,
            hideTable: false,
          },
        })
      );

      // Simulate fieldsToReset set to 'none
      toolkit.internalState.dispatch(
        internalStateActions.setProfileAppStateDefaultFieldsToReset({
          tabId,
          fieldsToReset: 'none',
        })
      );

      // Switch back to the incoming profile
      currentContexts = incomingContexts;

      const expectRestoredState = () => {
        expect(toolkit.getCurrentTab().appState.columns).toEqual(['restored_column']);
        expect(toolkit.getCurrentTab().appState.rowHeight).toBe(2);
        expect(toolkit.getCurrentTab().appState.breakdownField).toBe('restored_breakdown');
        expect(toolkit.getCurrentTab().appState.hideChart).toBe(false);
        expect(toolkit.getCurrentTab().appState.hideTable).toBe(true);
      };

      await waitFor(() => {
        expectRestoredState();
      });

      fetchDocumentsDeferred.resolve({ records: [] });

      await waitFor(() => {
        expectRestoredState();
      });
    });

    it('should apply profile app state defaults when switching to a new profile after fieldsToReset has been cleared to "none"', async () => {
      const toolkit = getDiscoverInternalStateMock();

      await toolkit.initializeTabs();
      const tabId = toolkit.getCurrentTab().id;
      await toolkit.initializeSingleTab({
        tabId,
        skipWaitForDataFetching: true,
      });

      const fetchDocumentsDeferred = Promise.withResolvers<{ records: never[] }>();

      mockFetchDocuments.mockImplementation(() => fetchDocumentsDeferred.promise);

      const { scopedProfilesManager$ } = selectTabRuntimeState(toolkit.runtimeStateManager, tabId);
      const scopedProfilesManager = scopedProfilesManager$.getValue();
      const initialContexts = scopedProfilesManager.getContexts();
      const incomingContexts = {
        ...initialContexts,
        dataSourceContext: {
          ...initialContexts.dataSourceContext,
          profileId: 'incoming-profile-id',
        },
      };
      let currentContexts = initialContexts;

      jest.spyOn(scopedProfilesManager, 'getContexts').mockImplementation(() => currentContexts);
      jest.spyOn(scopedProfilesManager, 'getProfiles').mockReturnValue([
        {},
        {
          getDefaultAppState: () => () => ({
            columns: [
              { name: 'message', width: 100 },
              { name: 'extension', width: 200 },
            ],
            rowHeight: 3,
            breakdownField: 'extension',
            hideChart: true,
            hideTable: false,
          }),
        },
        {},
      ]);
      const resolveDataSourceProfileSpy = jest
        .spyOn(scopedProfilesManager, 'resolveDataSourceProfile')
        .mockImplementation(async () => {
          currentContexts = incomingContexts;

          return { didProfileChange: true, isFirstResolution: false };
        });

      toolkit.internalState.dispatch(
        internalStateActions.assignNextDataView({
          tabId,
          dataView: dataViewMock,
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: {
            columns: ['custom_column'],
            rowHeight: 5,
            breakdownField: undefined,
            hideChart: true,
            hideTable: true,
          },
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.setProfileAppStateDefaultFieldsToReset({
          tabId,
          fieldsToReset: 'none',
        })
      );

      await waitFor(() => {
        expect(resolveDataSourceProfileSpy).toHaveBeenCalled();
        expect(toolkit.getCurrentTab().appState.breakdownField).toBe('extension');
        expect(toolkit.getCurrentTab().appState.hideChart).toBe(true);
        expect(toolkit.getCurrentTab().appState.hideTable).toBe(false);
      });

      fetchDocumentsDeferred.resolve({ records: [] });
      await toolkit.waitForDataFetching({ tabId });

      expect(toolkit.getCurrentTab().profileAppStateDefaults.fieldsToReset).toEqual('none');
      expect(toolkit.getCurrentTab().appState.columns).toEqual(['message', 'extension']);
      expect(toolkit.getCurrentTab().appState.rowHeight).toBe(3);
      expect(toolkit.getCurrentTab().appState.breakdownField).toBe('extension');
      expect(toolkit.getCurrentTab().appState.hideChart).toBe(true);
      expect(toolkit.getCurrentTab().appState.hideTable).toBe(false);
    });

    it('should update app state from profile app state defaults', async () => {
      mockFetchDocuments.mockResolvedValue({ records: [] });
      const stateContainer = getDiscoverStateMock({ isTimeBased: true });
      const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
      const dataUnsub = dataState.subscribe();
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.initializeAndSync)()
      );
      const { scopedProfilesManager$ } = selectTabRuntimeState(
        stateContainer.runtimeStateManager,
        stateContainer.getCurrentTab().id
      );

      await scopedProfilesManager$.getValue().resolveDataSourceProfile({});
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.assignNextDataView)({
          dataView: dataViewMock,
        })
      );
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(
          internalStateActions.setProfileAppStateDefaultFieldsToReset
        )({
          fieldsToReset: ['columns', 'rowHeight', 'breakdownField'],
        })
      );

      dataState.data$.totalHits$.next({
        fetchStatus: FetchStatus.COMPLETE,
        result: 0,
      });
      dataState.refetch$.next(undefined);

      await waitFor(() => {
        expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.COMPLETE);
      });
      expect(stateContainer.getCurrentTab().profileAppStateDefaults.fieldsToReset).toEqual('none');
      expect(stateContainer.getCurrentTab().appState.columns).toEqual(['message', 'extension']);
      expect(stateContainer.getCurrentTab().appState.rowHeight).toEqual(3);
      dataUnsub();
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.stopSyncing)()
      );
    });

    it('should fall back to shared layout state when switching to a new profile without layout overrides', async () => {
      const services = createDiscoverServicesMock();
      services.storage.get = jest.fn((key: string) => {
        if (key === 'discover:chartHidden') {
          return true;
        }

        if (key === 'discover:tableHidden') {
          return false;
        }

        return undefined;
      });

      const toolkit = getDiscoverInternalStateMock({ services });

      await toolkit.initializeTabs();

      const tabId = toolkit.getCurrentTab().id;
      const fetchDocumentsDeferred = Promise.withResolvers<{ records: never[] }>();

      mockFetchDocuments.mockImplementation(() => fetchDocumentsDeferred.promise);

      const { scopedProfilesManager$ } = selectTabRuntimeState(toolkit.runtimeStateManager, tabId);
      const scopedProfilesManager = scopedProfilesManager$.getValue();
      const initialContexts = scopedProfilesManager.getContexts();
      const incomingContexts = {
        ...initialContexts,
        dataSourceContext: {
          ...initialContexts.dataSourceContext,
          profileId: 'incoming-profile-id',
        },
      };
      let currentContexts = initialContexts;

      jest.spyOn(scopedProfilesManager, 'getContexts').mockImplementation(() => currentContexts);
      const resolveDataSourceProfileSpy = jest
        .spyOn(scopedProfilesManager, 'resolveDataSourceProfile')
        .mockImplementation(async () => {
          currentContexts = incomingContexts;

          return { didProfileChange: true, isFirstResolution: false };
        });

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: {
            hideChart: false,
            hideTable: false,
          },
        })
      );
      toolkit.internalState.dispatch(
        internalStateActions.setProfileAppStateDefaultFieldsToReset({
          tabId,
          fieldsToReset: 'none',
        })
      );

      await toolkit.initializeSingleTab({
        tabId,
        skipWaitForDataFetching: true,
      });

      await waitFor(() => {
        expect(resolveDataSourceProfileSpy).toHaveBeenCalled();
        expect(toolkit.getCurrentTab().appState.hideChart).toBe(true);
        expect(toolkit.getCurrentTab().appState.hideTable).toBe(false);
      });

      fetchDocumentsDeferred.resolve({ records: [] });
      await toolkit.waitForDataFetching({ tabId });

      expect(toolkit.getCurrentTab().profileAppStateDefaults.fieldsToReset).toEqual('none');
      expect(toolkit.getCurrentTab().appState.columns).toEqual(['default_column']);
      expect(toolkit.getCurrentTab().appState.hideChart).toBe(true);
      expect(toolkit.getCurrentTab().appState.hideTable).toBe(false);
      expect(toolkit.getCurrentTab().appState.rowHeight).toBeUndefined();
    });

    it('should not update app state from profile app state defaults', async () => {
      const stateContainer = getDiscoverStateMock({ isTimeBased: true });
      const dataState = initializeDataStateInDiscoverStateMock(stateContainer);
      const dataUnsub = dataState.subscribe();
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.initializeAndSync)()
      );
      const { scopedProfilesManager$ } = selectTabRuntimeState(
        stateContainer.runtimeStateManager,
        stateContainer.getCurrentTab().id
      );

      await scopedProfilesManager$.getValue().resolveDataSourceProfile({});
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.assignNextDataView)({
          dataView: dataViewMock,
        })
      );
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(
          internalStateActions.setProfileAppStateDefaultFieldsToReset
        )({
          fieldsToReset: 'none',
        })
      );
      dataState.data$.totalHits$.next({
        fetchStatus: FetchStatus.COMPLETE,
        result: 0,
      });
      dataState.refetch$.next(undefined);
      await waitFor(() => {
        expect(dataState.data$.main$.value.fetchStatus).toBe(FetchStatus.COMPLETE);
      });
      expect(stateContainer.getCurrentTab().profileAppStateDefaults.fieldsToReset).toEqual('none');
      expect(stateContainer.getCurrentTab().appState.columns).toEqual(['default_column']);
      expect(stateContainer.getCurrentTab().appState.rowHeight).toBeUndefined();
      dataUnsub();
      stateContainer.internalState.dispatch(
        stateContainer.injectCurrentTab(internalStateActions.stopSyncing)()
      );
    });
  });

  describe('cascaded documents', () => {
    let trackCascadeEvent: jest.SpiedFunction<ScopedDiscoverEBTManager['trackCascadeEvent']>;

    beforeEach(() => {
      trackCascadeEvent = jest
        .spyOn(ScopedDiscoverEBTManager.prototype, 'trackCascadeEvent')
        .mockImplementation(() => {});
    });

    afterEach(() => {
      trackCascadeEvent.mockRestore();
    });

    const setup = async ({
      featureFlagEnabled = true,
      esql = 'FROM test | STATS count() BY colA, colB',
    }: { featureFlagEnabled?: boolean; esql?: string } = {}) => {
      const services = createDiscoverServicesMock();

      jest
        .spyOn(services.discoverFeatureFlags, 'getCascadeLayoutEnabled')
        .mockReturnValue(featureFlagEnabled);

      const toolkit = getDiscoverInternalStateMock({ services });

      await toolkit.initializeTabs();

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: {
            query: { esql },
          },
        })
      );

      await toolkit.initializeSingleTab({
        tabId: toolkit.getCurrentTab().id,
        skipWaitForDataFetching: true,
      });

      return { toolkit };
    };

    const TS_MULTIPLE_STATS_QUERY =
      'TS test | STATS peak = MAX(AVG_OVER_TIME(bytes)) BY colA, colB | STATS count = COUNT(peak) BY colA';

    it('should update available and selected cascade groups after fetching', async () => {
      const { toolkit } = await setup();

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([]);

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colA',
        'colB',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colA',
      ]);
    });

    it('should not update cascade groups if feature flag is disabled', async () => {
      const { toolkit } = await setup({ featureFlagEnabled: false });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([]);

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([]);
    });

    it('should reset selected cascade groups when available groups change', async () => {
      const { toolkit } = await setup();

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colA',
        'colB',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colA',
      ]);

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: {
            query: {
              esql: 'FROM test | STATS count() BY colC, colD',
            },
          },
        })
      );

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colC',
        'colD',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colC',
      ]);
    });

    it('should keep selected cascade groups when available groups do not change', async () => {
      const { toolkit } = await setup();

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colA',
        'colB',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colA',
      ]);

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: {
            query: {
              esql: 'FROM test | STATS count() BY colB, colA',
            },
          },
        })
      );

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colB',
        'colA',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colA',
      ]);
    });

    it('should clear cascade groups when query is not ES|QL', async () => {
      const { toolkit } = await setup();

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([
        'colA',
        'colB',
      ]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([
        'colA',
      ]);

      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: {
            query: {
              language: 'kuery',
              query: 'response:200',
            },
          },
        })
      );

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([]);
    });

    it('should offer no cascade groups for a TS query with multiple STATS commands, and report why', async () => {
      const { toolkit } = await setup({ esql: TS_MULTIPLE_STATS_QUERY });

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(toolkit.getCurrentTab().cascadedDocumentsState.selectedCascadeGroups).toEqual([]);
      expect(trackCascadeEvent).toHaveBeenCalledTimes(1);
      expect(trackCascadeEvent).toHaveBeenCalledWith({
        eventName: 'cascaded_documents_unsupported_query',
        tabId: toolkit.getCurrentTab().id,
        exclusionReason: 'timeseries_multiple_stats',
      });
    });

    it('should report an unsupported query once, however often it is fetched', async () => {
      const { toolkit } = await setup({ esql: TS_MULTIPLE_STATS_QUERY });

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });
      expect(trackCascadeEvent).toHaveBeenCalledTimes(1);

      toolkit.getCurrentTabDataStateContainer().fetch();

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(trackCascadeEvent).toHaveBeenCalledTimes(1);
    });

    it('should offer no cascade groups for a query declaring a FORK command, and report why', async () => {
      const { toolkit } = await setup({
        esql: 'FROM test | FORK (WHERE bytes > 1000) (WHERE bytes <= 1000) | STATS count = COUNT(*) BY colA',
      });

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(trackCascadeEvent).toHaveBeenCalledWith({
        eventName: 'cascaded_documents_unsupported_query',
        tabId: toolkit.getCurrentTab().id,
        exclusionReason: 'fork_command',
      });
    });

    it('should not report queries that simply do not describe a cascade', async () => {
      const { toolkit } = await setup({ esql: 'FROM test | WHERE bytes > 1000 | LIMIT 10' });

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(toolkit.getCurrentTab().cascadedDocumentsState.availableCascadeGroups).toEqual([]);
      expect(trackCascadeEvent).not.toHaveBeenCalled();
    });

    it('should not report an unsupported query while the cascade feature flag is off', async () => {
      const { toolkit } = await setup({
        esql: TS_MULTIPLE_STATS_QUERY,
        featureFlagEnabled: false,
      });

      await toolkit.waitForDataFetching({ tabId: toolkit.getCurrentTab().id });

      expect(trackCascadeEvent).not.toHaveBeenCalled();
    });
  });
});
