/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject, firstValueFrom } from 'rxjs';

import {
  AS_CODE_DATA_VIEW_REFERENCE_TYPE,
  AS_CODE_DATA_VIEW_SPEC_TYPE,
  AS_CODE_ESQL_DATA_SOURCE_TYPE,
} from '@kbn/as-code-data-views-schema';
import type { DiscoverSessionApiEmbeddableTab } from '@kbn/as-code-discover-schema';
import type { SerializedSearchSourceFields } from '@kbn/data-plugin/common';
import { createSearchSourceMock } from '@kbn/data-plugin/public/mocks';
import type { DataView } from '@kbn/data-views-plugin/common';
import { SHOW_FIELD_STATISTICS } from '@kbn/discover-utils';
import { DiscoverTabType } from '@kbn/discover-session-constants';
import { buildDataViewMock, deepMockedFields } from '@kbn/discover-utils/src/__mocks__';
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import {
  apiHasUniqueId,
  apiPublishesEsql,
  apiPublishesTimeRange,
  apiPublishesUnsavedChanges,
  type PhaseEvent,
  type PresentationContainer,
  type PublishesUnifiedSearch,
} from '@kbn/presentation-publishing';
import { VIEW_MODE, type DiscoverSessionTabTypeState } from '@kbn/saved-search-plugin/common';
import { act, render, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';

import {
  FilterStateStore,
  type AggregateQuery,
  type Filter,
  type Query,
  type TimeRange,
} from '@kbn/es-query';
import type { EmbeddableApiRegistration } from '@kbn/embeddable-plugin/public/react_embeddable_system/types';
import { createProfileStateRegistry, METRICS_STATE_DEF } from '../../common/context_awareness';
import { fromStoredTabTypeState } from '../../common/session/tab_type_state';
import { createDataViewDataSource } from '../../common/data_sources';
import type { SearchEmbeddableState } from '../../common/embeddable/types';
import { discoverServiceMock } from '../__mocks__/services';
import { createStartContractMock } from '../__mocks__/start_contract';
import { ViewSavedSearchAction } from './actions/view_saved_search_action';
import { discoverSessionInternalDataSchema } from '../../server/api/internal_schema';
import { getDiscoverSessionEmbeddableSchema } from '../../server/embeddable/schema';
import { getSearchEmbeddableFactory } from './get_search_embeddable_factory';
import * as serializationUtils from './utils/serialization_utils';
import type {
  SearchEmbeddableApi,
  SearchEmbeddablePanelApiState,
  SearchEmbeddableRuntimeState,
} from './types';
import {
  EMPTY_CONTEXT_AWARENESS_TOOLKIT,
  SolutionType,
  type ContextAwarenessToolkit,
} from '../context_awareness';
import { TEST_PROFILE_STATE_DEF } from '../context_awareness/__mocks__/profile_state';
import {
  mockInitializeDrilldownsManager,
  setStubKibanaServices,
} from '@kbn/embeddable-plugin/public/mocks';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { mockGetDrilldownsSchema } from '@kbn/embeddable-plugin/server/mocks';
import { initializeDrilldownsManager } from '@kbn/embeddable-plugin/public/drilldowns/drilldowns_manager';

describe('saved search embeddable', () => {
  setStubKibanaServices();

  const dataViewMock = buildDataViewMock({ name: 'the-data-view', fields: deepMockedFields });

  const classicTab = {
    type: DiscoverTabType.Default,
    column_order: ['message', 'extension'],
    row_height: 3,
    header_row_height: 5,
    rows_per_page: 50,
    sample_size: 250,
    filters: [],
    sort: [],
    view_mode: VIEW_MODE.DOCUMENT_LEVEL,
    data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: dataViewMock.id ?? '' },
  } satisfies DiscoverSessionApiEmbeddableTab;

  const getEsqlTab = (tabTypeState?: DiscoverSessionTabTypeState) =>
    ({
      ...fromStoredTabTypeState(tabTypeState),
      sort: [],
      data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: 'TS metrics-*' },
    }) satisfies DiscoverSessionApiEmbeddableTab;

  const getInitialRuntimeState = ({
    searchMock,
    dataView = dataViewMock,
    tab = classicTab,
    partialState = {},
  }: {
    searchMock?: jest.Mock;
    dataView?: DataView;
    tab?: DiscoverSessionApiEmbeddableTab;
    partialState?: Partial<SearchEmbeddableRuntimeState>;
  } = {}): SearchEmbeddableRuntimeState => {
    const searchSource = createSearchSourceMock({ index: dataView }, undefined, searchMock);
    discoverServiceMock.data.search.searchSource.create = jest
      .fn()
      .mockResolvedValueOnce(searchSource);

    return {
      time_range: { from: 'now-15m', to: 'now' },
      panelTab: { tab },
      ...partialState,
    };
  };

  let runtimeState = getInitialRuntimeState();
  let deserializeStateSpy: jest.SpiedFunction<typeof serializationUtils.deserializeState>;
  const defaultProfileStateRegistry = discoverServiceMock.profileStateRegistry;

  beforeEach(() => {
    deserializeStateSpy = jest
      .spyOn(serializationUtils, 'deserializeState')
      .mockImplementation(async () => runtimeState);
    mockedEditableDashboardApi.setFocusedPanelId.mockClear();
    mockedEditableDashboardApi.setViewMode.mockClear();
    mockedEditableDashboardApi.isEditableByUser = true;
    editableDashboardViewMode$.next('edit');
    discoverServiceMock.capabilities.dashboard_v2 = { showWriteControls: true };
  });

  afterEach(() => {
    deserializeStateSpy.mockRestore();
    discoverServiceMock.profileStateRegistry = defaultProfileStateRegistry;
  });

  const mockServices = {
    discoverServices: discoverServiceMock,
    startServices: {
      executeTriggerActions: jest.fn(),
      isEditable: jest.fn().mockReturnValue(true),
    },
  };

  const uuid = 'mock-embeddable-id';
  const byValueInitialState: SearchEmbeddableState = {
    attributes: {
      title: 'By value Discover session',
      description: '',
      sort: [],
      columns: [],
      grid: {},
      hideChart: false,
      hideTable: false,
      isTextBasedQuery: false,
      kibanaSavedObjectMeta: {
        searchSourceJSON: '{}',
      },
      tabs: [],
    },
  };
  const factory = getSearchEmbeddableFactory(mockServices);
  const dashboadFilters = new BehaviorSubject<Filter[] | undefined>(undefined);
  const mockedDashboardApi = {
    filters$: dashboadFilters,
    timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
    query$: new BehaviorSubject<Query | AggregateQuery | undefined>(undefined),
  } as unknown as PresentationContainer & PublishesUnifiedSearch;

  const getSearchResponse = (nrOfHits: number) => {
    const hits = new Array(nrOfHits).fill(null).map((_, idx) => ({ id: idx }));
    return {
      rawResponse: {
        hits: { hits, total: nrOfHits },
      },
      isPartial: false,
      isRunning: false,
    };
  };

  const createSearchFnMock = (nrOfHits: number) => {
    let resolveSearch = () => {};
    const search = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveSearch = () => {
            resolve({
              rawResponse: getSearchResponse(nrOfHits).rawResponse,
              pagination: {
                hasNextPage: jest.fn().mockReturnValue(false),
                nextPage: jest.fn(async () => null),
              },
            });
          };
        })
    );
    discoverServiceMock.data.search.dslPaginated =
      search as unknown as typeof discoverServiceMock.data.search.dslPaginated;
    return { search, resolveSearch: () => resolveSearch() };
  };

  const createSearchErrorFnMock = (error: Error) => {
    let rejectSearch = () => {};
    const search = jest.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectSearch = () => reject(error);
        })
    );
    discoverServiceMock.data.search.dslPaginated =
      search as unknown as typeof discoverServiceMock.data.search.dslPaginated;
    return { search, rejectSearch: () => rejectSearch() };
  };

  const finalizeApiMock = (
    api: EmbeddableApiRegistration<SearchEmbeddablePanelApiState, SearchEmbeddableApi>
  ) => ({
    ...api,
    applySerializedState: () => undefined,
    uuid,
    type: factory.type,
    parentApi: mockedDashboardApi,
    phase$: new BehaviorSubject<PhaseEvent | undefined>(undefined),
  });

  const editableDashboardViewMode$ = new BehaviorSubject<'view' | 'edit'>('edit');
  const mockedEditableDashboardApi = {
    ...mockedDashboardApi,
    getAppContext: jest.fn().mockReturnValue({
      currentAppId: 'dashboard',
      getCurrentPath: jest.fn().mockReturnValue('/dashboard'),
    }),
    isEditableByUser: true,
    setFocusedPanelId: jest.fn(),
    setViewMode: jest.fn((viewMode: 'view' | 'edit') => editableDashboardViewMode$.next(viewMode)),
    viewMode$: editableDashboardViewMode$,
  };

  const finalizeEditableApiMock = (
    api: EmbeddableApiRegistration<SearchEmbeddablePanelApiState, SearchEmbeddableApi>
  ) => ({
    ...api,
    applySerializedState: () => undefined,
    uuid,
    type: factory.type,
    parentApi: mockedEditableDashboardApi,
    phase$: new BehaviorSubject<PhaseEvent | undefined>(undefined),
  });

  const waitOneTick = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

  describe('search embeddable component', () => {
    it('should render empty grid when empty data is returned', async () => {
      const { search, resolveSearch } = createSearchFnMock(0);
      runtimeState = getInitialRuntimeState({ searchMock: search });
      const { Component, api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete
      const discoverComponent = render(<Component />);

      // wait for data fetching
      expect(api.dataLoading$.getValue()).toBe(true);
      resolveSearch();
      await waitOneTick();
      expect(api.dataLoading$.getValue()).toBe(false);

      await waitFor(() => {
        expect(discoverComponent.queryByTestId('embeddedSavedSearchDocTable')).toBeInTheDocument();
        expect(discoverComponent.getByTestId('embeddedSavedSearchDocTable').textContent).toEqual(
          'No results found'
        );
      });
    });

    describe('load more', () => {
      const createHits = (ids: number[]) =>
        ids.map((id) => ({
          _id: `${id}`,
          _index: 'the-data-view',
          _source: { message: `message ${id}` },
          sort: [id],
        }));

      const mockPaginatedSearch = ({
        hasNextPage,
        nextPage,
        total,
      }: {
        hasNextPage: boolean;
        nextPage: jest.Mock;
        total: number;
      }) => {
        discoverServiceMock.data.search.dslPaginated = jest.fn().mockResolvedValue({
          rawResponse: { hits: { hits: createHits([1, 2]), total } },
          pagination: { hasNextPage: jest.fn().mockReturnValue(hasNextPage), nextPage },
        }) as unknown as typeof discoverServiceMock.data.search.dslPaginated;
      };

      const renderPanel = async () => {
        runtimeState = getInitialRuntimeState();
        const { Component, api } = await factory.buildEmbeddable({
          initializeDrilldownsManager: mockInitializeDrilldownsManager,
          initialState: { ref_id: 'id', overrides: {} },
          finalizeApi: finalizeApiMock,
          uuid,
          parentApi: mockedDashboardApi,
        });
        await waitOneTick(); // wait for build to complete
        const panel = render(<Component />);
        // the footer shows while fewer rows than hits are loaded
        await panel.findByTestId('unifiedDataTableFooter');
        return { panel, api };
      };

      it('loads the next page from the Load more link', async () => {
        const nextPage = jest.fn().mockResolvedValue({
          rawResponse: { hits: { hits: createHits([3]), total: 3 } },
          pagination: { hasNextPage: jest.fn().mockReturnValue(false), nextPage: jest.fn() },
        });
        mockPaginatedSearch({ hasNextPage: true, nextPage, total: 3 });
        const { panel } = await renderPanel();

        await userEvent.click(await panel.findByTestId('dscGridSampleSizeFetchMoreLink'));

        await waitFor(() => expect(nextPage).toHaveBeenCalledTimes(1));
        // every hit is loaded now, so there is nothing left to offer
        await waitFor(() => {
          expect(panel.queryByTestId('unifiedDataTableFooter')).not.toBeInTheDocument();
        });
      });

      it('does not offer Load more when no next page can be loaded', async () => {
        // The total counts more hits than can be loaded, e.g. hits on a failed shard
        mockPaginatedSearch({ hasNextPage: false, nextPage: jest.fn(), total: 5 });

        const { panel } = await renderPanel();

        expect(panel.queryByTestId('dscGridSampleSizeFetchMoreLink')).not.toBeInTheDocument();
      });

      it('aborts the page that is loading when the panel requests are cancelled', async () => {
        const nextPage = jest.fn().mockImplementation(
          (options: { abortSignal: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              options.abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
            })
        );
        mockPaginatedSearch({ hasNextPage: true, nextPage, total: 3 });
        const { panel, api } = await renderPanel();

        await userEvent.click(await panel.findByTestId('dscGridSampleSizeFetchMoreLink'));
        await waitFor(() => expect(nextPage).toHaveBeenCalledTimes(1));
        expect(api.dataLoading$.getValue()).toBe(true);

        act(() => api.cancelRequests());

        await waitFor(() => {
          expect(nextPage.mock.calls[0][0].abortSignal.aborted).toBe(true);
          expect(api.dataLoading$.getValue()).toBe(false);
        });
      });
    });

    it('should render field stats table in AGGREGATED_LEVEL view mode and not fetch documents', async () => {
      const { search } = createSearchFnMock(0);
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        tab: { ...classicTab, view_mode: VIEW_MODE.AGGREGATED_LEVEL },
      });

      discoverServiceMock.uiSettings.get = jest.fn().mockImplementation((key: string) => {
        if (key === SHOW_FIELD_STATISTICS) return true;
      });

      const { Component, api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete

      const discoverComponent = render(<Component />);

      // Field statistics mode should not trigger document fetching
      expect(search).not.toHaveBeenCalled();
      expect(api.dataLoading$.getValue()).toBe(false);

      expect(discoverComponent.queryByTestId('dscFieldStatsEmbeddedContent')).toBeInTheDocument();
    });

    it('should defer to the platform blocking panel when the query fails outside inline editing', async () => {
      const searchError = new Error('Query failed');
      const { search, rejectSearch } = createSearchErrorFnMock(searchError);
      runtimeState = getInitialRuntimeState({ searchMock: search });
      const { Component, api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();
      const discoverComponent = renderWithI18n(<Component />);

      rejectSearch();
      await waitOneTick();

      expect(api.blockingError$.getValue()).toBe(searchError);
      await waitFor(() => {
        expect(discoverComponent.container).toBeEmptyDOMElement();
      });
    });

    it('should edit in Discover instead of inline editing when there is a blocking error', async () => {
      const searchError = new Error('Query failed');
      const { search, rejectSearch } = createSearchErrorFnMock(searchError);
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        partialState: { savedObjectId: 'id' },
      });
      const navigateToEditor = jest.fn();
      discoverServiceMock.embeddable.getStateTransfer = jest
        .fn()
        .mockImplementation(() => ({ navigateToEditor }));
      (discoverServiceMock.locator.getLocation as jest.Mock).mockResolvedValue({
        app: 'discover',
        path: '/mock-url',
        state: {},
      });

      const { api, Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });
      await waitOneTick();
      renderWithI18n(<Component />);

      rejectSearch();
      await waitOneTick();
      expect(api.blockingError$.getValue()).toBe(searchError);

      await act(async () => {
        await api.onEdit?.();
      });

      expect(navigateToEditor).toHaveBeenCalledWith('discover', expect.anything());
      expect(api.overrideHoverActions$?.getValue()).toBe(false);
    });

    it('should keep a query failure non-blocking while inline editing so apply/discard stay reachable', async () => {
      const searchError = new Error('Query failed');
      const { search, rejectSearch } = createSearchErrorFnMock(searchError);
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        partialState: { savedObjectId: 'id' },
      });

      const { Component, api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });
      await waitOneTick();
      const discoverComponent = renderWithI18n(<Component />);

      await act(async () => {
        await api.onEdit?.();
      });
      rejectSearch();
      await waitOneTick();

      // there should be no blocking error in the inline editing mode
      expect(api.blockingError$.getValue()).toBe(undefined);

      await waitFor(() => {
        expect(discoverComponent.getByTestId('embeddableError')).toBeInTheDocument();
      });
      expect(
        discoverComponent.getByTestId('discoverEmbeddableInlineEditDiscardButton')
      ).toBeInTheDocument();
    });
  });

  describe('missing data view', () => {
    const getNoDataViewRuntimeState = (searchMock?: jest.Mock): SearchEmbeddableRuntimeState => {
      const searchSource = createSearchSourceMock({}, undefined, searchMock);
      const parentSearchSource = createSearchSourceMock({});
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockResolvedValueOnce(searchSource)
        .mockResolvedValueOnce(parentSearchSource);

      return {
        time_range: { from: 'now-15m', to: 'now' },
        panelTab: { tab: classicTab },
      };
    };

    it('should render missing data view prompt when data view is not found', async () => {
      runtimeState = getNoDataViewRuntimeState();
      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();
      const { queryByTestId } = renderWithI18n(<Component />);

      await waitFor(() => {
        expect(queryByTestId('discoverEmbeddableMissingDataViewCallout')).toBeVisible();
        expect(queryByTestId('discoverDocTable')).not.toBeInTheDocument();
      });
    });

    it('should publish the missing data view as the blocking error when the saved data view is gone', async () => {
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockRejectedValueOnce(
          new SavedObjectNotFound({
            type: 'index-pattern',
            typeDisplayName: 'data view',
            id: 'gone',
          })
        )
        .mockImplementation(async () => createSearchSourceMock({}));
      runtimeState = {
        time_range: { from: 'now-15m', to: 'now' },
        panelTab: { tab: classicTab },
      };

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      const blockingError = api.blockingError$.getValue();
      expect(blockingError).toBeInstanceOf(SavedObjectNotFound);
      expect(blockingError).toMatchObject({
        savedObjectType: 'index-pattern',
        savedObjectId: 'gone',
      });
    });

    it('should clear the blocking error when reinitialized with a tab whose data view exists', async () => {
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockRejectedValueOnce(
          new SavedObjectNotFound({
            type: 'index-pattern',
            typeDisplayName: 'data view',
            id: 'gone',
          })
        )
        .mockImplementation(async () => createSearchSourceMock({}));
      runtimeState = {
        time_range: { from: 'now-15m', to: 'now' },
        panelTab: { tab: classicTab },
      };

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: (apiRegistration) => ({
          ...finalizeApiMock(apiRegistration),
          applySerializedState: apiRegistration.applySerializedState,
        }),
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();
      expect(api.blockingError$.getValue()).toBeInstanceOf(SavedObjectNotFound);

      await act(async () => {
        await api.applySerializedState({ savedObjectId: 'id' });
      });

      expect(api.blockingError$.getValue()).toBeUndefined();
    });

    it('should not fetch data when data view is missing', async () => {
      const { search } = createSearchFnMock(0);
      runtimeState = getNoDataViewRuntimeState(search);

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(search).not.toHaveBeenCalled();
      expect(api.dataLoading$.getValue()).toBe(false);
    });

    it('should render a tab when another tab of the session has a deleted data view', async () => {
      const deletedDataViewId = 'deleted-data-view';
      const sessionTab = (id: string, dataViewId: string) => ({
        id,
        label: id,
        data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: dataViewId },
      });
      jest.mocked(discoverServiceMock.discoverSessionClient.get).mockResolvedValue({
        id: 'id',
        data: discoverSessionInternalDataSchema.parse({
          title: 'Session',
          tabs: [sessionTab('tab-1', 'data-view'), sessionTab('tab-2', deletedDataViewId)],
        }),
        meta: { managed: false },
        resolve: { outcome: 'exactMatch' },
      });
      deserializeStateSpy.mockRestore();

      const { search, resolveSearch } = createSearchFnMock(0);
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockImplementation(async (fields?: SerializedSearchSourceFields) => {
          if (fields?.index === deletedDataViewId) {
            throw new SavedObjectNotFound({ type: 'index-pattern', id: deletedDataViewId });
          }
          return createSearchSourceMock(
            fields?.index === 'data-view' ? { index: dataViewMock } : {},
            undefined,
            search
          );
        });

      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', selected_tab_id: 'tab-1', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      const { queryByTestId } = renderWithI18n(<Component />);
      resolveSearch();

      await waitFor(() => {
        expect(queryByTestId('embeddedSavedSearchDocTable')).toBeInTheDocument();
      });
    });
  });

  describe('search embeddable api', () => {
    const initialTabTypeState: DiscoverSessionTabTypeState = {
      type: DiscoverTabType.Metrics,
      dimensions: ['initial.dimension'],
      searchTerm: 'cpu',
      counterAggregation: 'max',
      gaugeAggregation: 'avg',
      histogramPercentile: 'p99',
    };

    describe('applySerializedState', () => {
      it.each([
        {
          type: DiscoverTabType.Metrics,
          tabTypeState: { ...initialTabTypeState, dimensions: ['restored.dimension'] },
        },
        { type: DiscoverTabType.Default, tabTypeState: undefined },
      ])('restores $type profile state in savedSearch$', async ({ tabTypeState }) => {
        runtimeState = getInitialRuntimeState({ tab: getEsqlTab(initialTabTypeState) });

        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager: mockInitializeDrilldownsManager,
          initialState: byValueInitialState,
          finalizeApi: (apiRegistration) => ({
            ...finalizeApiMock(apiRegistration),
            applySerializedState: apiRegistration.applySerializedState,
          }),
          uuid,
          parentApi: mockedDashboardApi,
        });
        await waitOneTick();

        expect(api.savedSearch$.getValue().tabTypeState).toEqual(initialTabTypeState);

        runtimeState = getInitialRuntimeState({ tab: getEsqlTab(tabTypeState) });
        await act(async () => {
          await api.applySerializedState(byValueInitialState);
        });

        expect(api.savedSearch$.getValue().tabTypeState).toEqual(tabTypeState);
        await waitOneTick(); // let the refetch triggered above settle before the next test
      });

      it('publishes the view mode of the new tab in savedSearch$', async () => {
        runtimeState = getInitialRuntimeState();

        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager: mockInitializeDrilldownsManager,
          initialState: byValueInitialState,
          finalizeApi: (apiRegistration) => ({
            ...finalizeApiMock(apiRegistration),
            applySerializedState: apiRegistration.applySerializedState,
          }),
          uuid,
          parentApi: mockedDashboardApi,
        });
        await waitOneTick();

        expect(api.savedSearch$.getValue().viewMode).toBe(VIEW_MODE.DOCUMENT_LEVEL);

        runtimeState = getInitialRuntimeState({
          tab: { ...classicTab, view_mode: VIEW_MODE.AGGREGATED_LEVEL },
        });
        await act(async () => {
          await api.applySerializedState(byValueInitialState);
        });

        expect(api.savedSearch$.getValue().viewMode).toBe(VIEW_MODE.AGGREGATED_LEVEL);
        await waitOneTick(); // Let the new tab's search settle before the next test.
      });

      it('has no unsaved changes when a reset shows the new first tab of the session', async () => {
        const tab = { id: 'tab-1', label: 'Tab 1' };
        const newFirstTab = { id: 'new-tab', label: 'New tab' };
        const lastSavedState = { ref_id: 'id', overrides: {} };
        const parentApi = {
          ...mockedDashboardApi,
          lastSavedStateForChild$: () => new BehaviorSubject(lastSavedState),
          getLastSavedStateForChild: () => lastSavedState,
        };
        runtimeState = getInitialRuntimeState({
          partialState: { savedObjectId: 'id', selectedTabId: tab.id, tabs: [tab] },
        });

        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager,
          initialState: lastSavedState,
          finalizeApi: (apiRegistration) => ({
            ...finalizeApiMock(apiRegistration),
            applySerializedState: apiRegistration.applySerializedState,
            parentApi,
          }),
          uuid,
          parentApi,
        });
        await waitOneTick();

        runtimeState = getInitialRuntimeState({
          partialState: {
            savedObjectId: 'id',
            selectedTabId: newFirstTab.id,
            tabs: [newFirstTab, tab],
          },
        });
        await act(async () => {
          await api.applySerializedState(lastSavedState);
        });

        const hasUnsavedChanges = apiPublishesUnsavedChanges(api)
          ? await firstValueFrom(api.hasUnsavedChanges$)
          : undefined;
        expect(hasUnsavedChanges).toBe(false);
        await waitOneTick();
      });
    });

    it('should not fetch data if only a new input title is set', async () => {
      const { search, resolveSearch } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete

      // wait for data fetching
      expect(api.dataLoading$.getValue()).toBe(true);
      resolveSearch();
      await waitOneTick();
      expect(api.dataLoading$.getValue()).toBe(false);

      expect(search).toHaveBeenCalledTimes(1);
      api.setTitle('custom title');
      await waitOneTick();
      expect(search).toHaveBeenCalledTimes(1);
    });

    it('should reflect whether the initial query is an ES|QL query via esql$', async () => {
      const { search } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });

      // getInitialRuntimeState() above sets up its own (query-less) searchSource mock;
      // override it here with one that has an ES|QL query.
      const esqlSearchSource = createSearchSourceMock(
        { index: dataViewMock, query: { esql: 'FROM kibana_sample_data_logs | LIMIT 1' } },
        undefined,
        search
      );
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockResolvedValueOnce(esqlSearchSource);

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(api.esql$.getValue().length).toBeGreaterThan(0);
    });

    it('should not restore the saved data view of an ES|QL panel', async () => {
      const { search } = createSearchFnMock(1);
      const esqlSearchSource = createSearchSourceMock(
        { index: dataViewMock, query: { esql: 'FROM kibana_sample_data_logs | LIMIT 1' } },
        undefined,
        search
      );
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        tab: {
          type: DiscoverTabType.Default,
          sort: [],
          data_source: {
            type: AS_CODE_ESQL_DATA_SOURCE_TYPE,
            query: 'FROM kibana_sample_data_logs | LIMIT 1',
          },
        },
      });
      const createSearchSource = jest
        .fn()
        .mockResolvedValueOnce(esqlSearchSource)
        .mockResolvedValueOnce(createSearchSourceMock({}, undefined, search));
      discoverServiceMock.data.search.searchSource.create = createSearchSource;

      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      const [serializedFields] = createSearchSource.mock.calls[0];
      expect(serializedFields.query).toEqual({ esql: 'FROM kibana_sample_data_logs | LIMIT 1' });
      expect(serializedFields).not.toHaveProperty('index');
    });

    it('should neither run nor serialize a Classic query set on an ES|QL panel', async () => {
      const { search } = createSearchFnMock(1);
      const esqlQuery = { esql: 'FROM kibana_sample_data_logs | LIMIT 1' };
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        tab: {
          type: DiscoverTabType.Default,
          sort: [],
          data_source: { type: AS_CODE_ESQL_DATA_SOURCE_TYPE, query: esqlQuery.esql },
        },
      });
      const esqlSearchSource = createSearchSourceMock(
        { index: dataViewMock, query: esqlQuery },
        undefined,
        search
      );
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockResolvedValueOnce(esqlSearchSource);

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();
      const serializedState = api.serializeState();

      api.setQuery({ language: 'kuery', query: 'extension: png' });

      expect(api.savedSearch$.getValue().searchSource.getField('query')).toEqual(esqlQuery);
      expect(api.serializeState()).toEqual(serializedState);
    });

    it('should restore the saved data view of a classic panel', async () => {
      const { search } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });
      const createSearchSource = discoverServiceMock.data.search.searchSource.create as jest.Mock;

      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(createSearchSource.mock.calls[0][0]).toHaveProperty('index', dataViewMock.id);
    });

    it('should be empty for esql$ when the initial query is not an ES|QL query', async () => {
      const { search } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(api.esql$.getValue()).toEqual([]);
    });

    it('should support JSON export', async () => {
      const { search } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(api.supportsJsonExport).toBe(true);
    });

    it('should not provide inline editing overrides for by-value embeddables', async () => {
      const { search } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({ searchMock: search });

      discoverServiceMock.embeddable.getStateTransfer = jest.fn().mockReturnValue({
        navigateToEditor: jest.fn(),
      });
      (discoverServiceMock.locator.getLocation as jest.Mock).mockResolvedValue({
        app: 'discover',
        path: '/mock-url',
        state: {},
      });

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: byValueInitialState,
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });
      await waitOneTick();

      expect(api.overrideHoverActions$).toBeUndefined();
      expect(api.OverriddenHoverActionsComponent).toBeUndefined();
    });

    it('should enter inline edit mode and keep legacy discover edit behavior', async () => {
      const user = userEvent.setup();

      const { search, resolveSearch } = createSearchFnMock(1);

      runtimeState = getInitialRuntimeState({
        searchMock: search,
        partialState: { savedObjectId: 'id' },
      });
      const navigateToEditor = jest.fn();

      discoverServiceMock.embeddable.getStateTransfer = jest.fn().mockImplementation(() => ({
        navigateToEditor,
      }));
      (discoverServiceMock.locator.getLocation as jest.Mock).mockResolvedValue({
        app: 'discover',
        path: '/mock-url',
        state: {},
      });

      const { api, Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });
      await waitOneTick();

      const discoverComponent = render(<Component />);
      resolveSearch();
      await waitOneTick();

      expect(api.overrideHoverActions$?.getValue()).toBe(false);
      expect(api.OverriddenHoverActionsComponent).toBeDefined();
      expect(api.onEdit).toBeDefined();

      await act(async () => {
        await api.onEdit?.();
      });

      expect(api.overrideHoverActions$?.getValue()).toBe(true);
      expect(mockedEditableDashboardApi.setFocusedPanelId).toHaveBeenCalledWith(uuid);
      await waitFor(() => {
        expect(
          discoverComponent.getByTestId('discoverEmbeddableInlineEditApplyButton')
        ).toBeInTheDocument();
      });

      await user.click(discoverComponent.getByTestId('discoverEmbeddableInlineEditDiscardButton'));

      expect(api.overrideHoverActions$?.getValue()).toBe(false);
      await waitFor(() => {
        expect(
          discoverComponent.queryByTestId('discoverEmbeddableInlineEditApplyButton')
        ).not.toBeInTheDocument();
      });
    });

    it('should keep the inline edit actions on a tab in field statistics mode', async () => {
      runtimeState = getInitialRuntimeState({
        tab: { ...classicTab, view_mode: VIEW_MODE.AGGREGATED_LEVEL },
        partialState: { savedObjectId: 'id' },
      });
      discoverServiceMock.uiSettings.get = jest.fn().mockImplementation((key: string) => {
        if (key === SHOW_FIELD_STATISTICS) return true;
      });
      discoverServiceMock.embeddable.getStateTransfer = jest
        .fn()
        .mockImplementation(() => ({ navigateToEditor: jest.fn() }));

      const { api, Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });
      await waitOneTick();

      const discoverComponent = render(<Component />);
      await act(async () => {
        await api.onEdit?.();
      });

      expect(discoverComponent.getByTestId('dscFieldStatsEmbeddedContent')).toBeInTheDocument();
      const applyButton = await discoverComponent.findByTestId(
        'discoverEmbeddableInlineEditApplyButton'
      );
      expect(applyButton).toBeInTheDocument();
    });

    describe('anyStateChange$', () => {
      let embeddableApi: SearchEmbeddableApi;
      beforeEach((done) => {
        const { search } = createSearchFnMock(1);
        runtimeState = getInitialRuntimeState({ searchMock: search });
        factory
          .buildEmbeddable({
            initializeDrilldownsManager,
            initialState: { ref_id: 'id', overrides: {} },
            finalizeApi: finalizeApiMock,
            uuid,
            parentApi: mockedDashboardApi,
          })
          .then(({ api }) => {
            embeddableApi = api;
            done();
          })
          .catch(done);
      });

      test('should not emit on subscribe and emit when any state changes', (done) => {
        embeddableApi.anyStateChange$.subscribe(() => {
          try {
            const title = embeddableApi.title$.value;
            expect(title).toBe('cute puppies');
          } catch (error) {
            // title assertion fails when
            // anyStateChange$ emits on subscribe
            done(error);
            return;
          }
          done();
        });
        embeddableApi.setTitle('cute puppies');
      });

      test('should emit and serialize the tab when its columns change on the panel', () => {
        const onStateChange = jest.fn();
        embeddableApi.anyStateChange$.subscribe(onStateChange);

        embeddableApi.setColumns(['extension']);

        expect(onStateChange).toHaveBeenCalledTimes(1);
        expect(embeddableApi.serializeState()).toEqual(
          expect.objectContaining({
            tabs: [expect.objectContaining({ column_order: ['extension'] })],
          })
        );
      });

      test('should emit and serialize the tab when its filters change on the panel', () => {
        const onStateChange = jest.fn();
        const query = { match_phrase: { extension: 'png' } };
        embeddableApi.anyStateChange$.subscribe(onStateChange);

        embeddableApi.setFilters([{ meta: { index: dataViewMock.id }, query }]);

        expect(onStateChange).toHaveBeenCalledTimes(1);
        expect(embeddableApi.serializeState()).toEqual(
          expect.objectContaining({
            tabs: [
              expect.objectContaining({
                filters: [{ type: 'dsl', data_view_id: dataViewMock.id, dsl: { query } }],
              }),
            ],
          })
        );
      });

      test('should run and serialize the query set on the panel', () => {
        const query = { language: 'kuery', query: 'extension: png' };

        embeddableApi.setQuery(query);

        const { searchSource } = embeddableApi.savedSearch$.getValue();
        const serializedState = embeddableApi.serializeState();
        expect(searchSource.getField('query')).toEqual(query);
        expect(serializedState).toHaveProperty('tabs', [
          expect.objectContaining({ query: { language: 'kql', expression: 'extension: png' } }),
        ]);
      });

      test('should run only the filters the tab keeps', () => {
        const query = { match_phrase: { extension: 'png' } };
        const appFilter = { meta: { index: dataViewMock.id }, query };
        const pinnedFilter = {
          meta: { index: dataViewMock.id },
          query: { match_phrase: { extension: 'css' } },
          $state: { store: FilterStateStore.GLOBAL_STATE },
        };

        embeddableApi.setFilters([appFilter, pinnedFilter]);

        const { searchSource } = embeddableApi.savedSearch$.getValue();
        const savedFilter = { ...appFilter, meta: { ...appFilter.meta, type: 'custom' } };
        expect(searchSource.getField('filter')).toEqual([savedFilter]);
        expect(embeddableApi.filters$.getValue()).toEqual([savedFilter]);
      });
    });

    describe('dashboards-as-code schema', () => {
      const embeddableSchema = getDiscoverSessionEmbeddableSchema(mockGetDrilldownsSchema);
      const { discoverSessionClient, discoverSessionService } = discoverServiceMock;

      const mockCreateSession = () =>
        jest
          .mocked(discoverSessionClient.create)
          .mockClear()
          .mockImplementationOnce(async (data) => ({
            id: 'new-session',
            data: discoverSessionInternalDataSchema.parse(data),
            meta: { managed: false },
          }));

      const buildPanel = async (
        partialState?: Partial<SearchEmbeddableRuntimeState>,
        dataView = dataViewMock
      ) => {
        const { search } = createSearchFnMock(1);
        runtimeState = getInitialRuntimeState({ searchMock: search, partialState, dataView });
        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager,
          initialState: { ref_id: 'id', overrides: {} },
          finalizeApi: finalizeApiMock,
          uuid,
          parentApi: mockedDashboardApi,
        });
        await waitOneTick();
        return api;
      };

      it('publishes table settings without query results in savedSearch$', async () => {
        const api = await buildPanel();
        const savedSearch = api.savedSearch$.getValue();

        expect(savedSearch).toMatchObject({ columns: classicTab.column_order, managed: false });
        expect(savedSearch).not.toHaveProperty('rows');
        expect(savedSearch).not.toHaveProperty('inspectorAdapters');
      });

      it('serializes an edited by-value panel without losing any field', async () => {
        const api = await buildPanel();

        api.setQuery({ language: 'kuery', query: 'extension: png' });
        api.setFilters([{ meta: { index: dataViewMock.id }, query: { match_all: {} } }]);
        api.setColumns(['extension']);

        const serializedState = api.serializeState();
        expect(serializedState).toHaveProperty('tabs');
        expect(embeddableSchema.parse(serializedState)).toEqual(serializedState);
      });

      it('checks for duplicate library titles through the Discover session service', async () => {
        const api = await buildPanel();

        await api.hasLibraryItemWithTitle('Logs');

        expect(discoverSessionService.hasLibraryItemWithTitle).toHaveBeenCalledWith('Logs');
      });

      it('keeps edited columns when reopening a panel saved to the library', async () => {
        const create = mockCreateSession();
        const api = await buildPanel({ description: 'Recent events' });
        api.setColumns(['extension']);

        const id = await api.saveToLibrary('Logs');
        expect(create).toHaveBeenCalledWith({
          title: 'Logs',
          description: 'Recent events',
          tabs: [
            {
              ...classicTab,
              column_order: ['extension'],
              id: expect.any(String),
              label: 'Untitled',
            },
          ],
        });

        const serializedState = embeddableSchema.parse(api.getSerializedStateByReference(id));
        expect(serializedState).toHaveProperty('ref_id', 'new-session');
        expect(serializedState).toHaveProperty('overrides', {});

        const [[createRequest]] = create.mock.calls;
        jest.mocked(discoverSessionClient.get).mockResolvedValueOnce({
          id,
          data: discoverSessionInternalDataSchema.parse(createRequest),
          meta: { managed: false },
          resolve: { outcome: 'exactMatch' },
        });
        deserializeStateSpy.mockRestore();
        const { panelTab } = await serializationUtils.deserializeState({
          serializedState,
          discoverServices: discoverServiceMock,
        });
        expect(panelTab.tab?.column_order).toEqual(['extension']);
      });

      it.each([getEsqlTab(), getEsqlTab(initialTabTypeState)])(
        'keeps the sample size as an override when saving a $type ES|QL panel to the library',
        async (tab) => {
          mockCreateSession();
          const api = await buildPanel({
            panelTab: { tab: { ...tab, rows_per_page: 25, sample_size: 200 } },
          });

          const id = await api.saveToLibrary('Metrics');

          expect(api.getSerializedStateByReference(id)).toHaveProperty('overrides', {
            sample_size: 200,
          });
        }
      );

      it('saves the inline Data View with the ID used by its filter', async () => {
        const create = mockCreateSession();
        const dataView = buildDataViewMock({ title: 'logs-*', isPersisted: false });
        const tab: DiscoverSessionApiEmbeddableTab = {
          ...classicTab,
          data_source: { type: AS_CODE_DATA_VIEW_SPEC_TYPE, index_pattern: dataView.title },
        };
        const query = { match_all: {} };
        const api = await buildPanel({ panelTab: { tab } }, dataView);
        api.setFilters([{ meta: { index: dataView.id }, query }]);

        await api.saveToLibrary('Logs');

        const [[createRequest]] = create.mock.calls;
        expect(createRequest.tabs[0]).toMatchObject({
          data_source: { ...tab.data_source, id: dataView.id },
          filters: [{ data_view_id: dataView.id }],
        });
        expect(api.serializeState()).toHaveProperty('tabs', [
          expect.objectContaining({
            data_source: tab.data_source,
            filters: [{ type: 'dsl', dsl: { query } }],
          }),
        ]);
      });

      it('serializes the edited column order as a by-reference panel override', async () => {
        const sessionTab = { id: 'tab-1', label: 'Tab 1', tab: classicTab };
        const api = await buildPanel({
          savedObjectId: 'id',
          selectedTabId: sessionTab.id,
          tabs: [sessionTab],
        });

        api.setColumns(['extension']);

        const serializedState = api.serializeState();
        expect(serializedState).toMatchObject({
          ref_id: 'id',
          selected_tab_id: sessionTab.id,
          overrides: { column_order: ['extension'] },
        });
        expect(embeddableSchema.parse(serializedState)).toEqual(serializedState);
      });
    });
  });

  describe('deleted tab', () => {
    const renderDeletedTabPrompt = async ({
      viewMode,
      isEditableByUser,
    }: {
      viewMode: 'view' | 'edit';
      isEditableByUser: boolean;
    }) => {
      const { search } = createSearchFnMock(0);
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        partialState: {
          savedObjectId: 'id',
          selectedTabId: 'removed-tab',
          tabs: [{ id: 'tab-1' }, { id: 'tab-2' }] as SearchEmbeddableRuntimeState['tabs'],
        },
      });
      mockedEditableDashboardApi.isEditableByUser = isEditableByUser;
      editableDashboardViewMode$.next(viewMode);

      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });

      await waitOneTick();
      return renderWithI18n(<Component />);
    };

    it('should render the deleted tab prompt when the selected tab no longer exists', async () => {
      const { search } = createSearchFnMock(0);

      runtimeState = getInitialRuntimeState({
        searchMock: search,
        partialState: {
          savedObjectId: 'id',
          selectedTabId: 'removed-tab',
          tabs: [{ id: 'tab-1' }, { id: 'tab-2' }] as SearchEmbeddableRuntimeState['tabs'],
        },
      });

      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { savedObjectId: 'id' },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });

      await waitOneTick();
      const { queryByTestId } = renderWithI18n(<Component />);

      await waitFor(() => {
        expect(queryByTestId('discoverEmbeddableDeletedTabCallout')).toBeInTheDocument();
        expect(queryByTestId('discoverDocTable')).not.toBeInTheDocument();
      });
    });

    it('should show editable guidance in dashboard view mode', async () => {
      const component = await renderDeletedTabPrompt({ viewMode: 'view', isEditableByUser: true });

      await waitFor(() => {
        expect(component.getByTestId('discoverEmbeddableDeletedTabCallout')).toHaveTextContent(
          'Edit the panel to fix it.'
        );
        expect(
          component.getByTestId('discoverEmbeddableDeletedTabEditPanelLink')
        ).toBeInTheDocument();
        expect(component.queryByTestId('discoverDocTable')).not.toBeInTheDocument();
      });
    });

    it('should show inline-edit guidance in dashboard edit mode', async () => {
      const component = await renderDeletedTabPrompt({ viewMode: 'edit', isEditableByUser: true });

      await waitFor(() => {
        expect(component.getByTestId('discoverEmbeddableDeletedTabCallout')).toHaveTextContent(
          'Edit this panel to choose a different tab'
        );
        expect(component.queryByTestId('discoverDocTable')).not.toBeInTheDocument();
      });
    });

    it('should show read-only guidance in dashboard view mode', async () => {
      const component = await renderDeletedTabPrompt({ viewMode: 'view', isEditableByUser: false });

      await waitFor(() => {
        expect(component.getByTestId('discoverEmbeddableDeletedTabCallout')).toHaveTextContent(
          "Contact one of the dashboard's authors to fix it."
        );
        expect(
          component.queryByTestId('discoverEmbeddableDeletedTabEditPanelLink')
        ).not.toBeInTheDocument();
        expect(component.queryByTestId('discoverDocTable')).not.toBeInTheDocument();
      });
    });

    it.each(['removed-tab', 'tab-without-data-view'])(
      'should not offer unlinking when the selected tab cannot be shown (%s)',
      async (selectedTabId) => {
        runtimeState = getInitialRuntimeState({
          partialState: {
            savedObjectId: 'id',
            selectedTabId,
            tabs: [
              { id: 'tab-with-data-view', tab: {} },
              { id: 'tab-without-data-view' },
            ] as SearchEmbeddableRuntimeState['tabs'],
          },
        });

        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager: mockInitializeDrilldownsManager,
          initialState: { ref_id: 'id', overrides: {} },
          finalizeApi: finalizeApiMock,
          uuid,
          parentApi: mockedDashboardApi,
        });
        await waitOneTick();

        expect(await api.canUnlinkFromLibrary()).toBe(false);
      }
    );
  });

  describe('context awareness', () => {
    beforeAll(() => {
      jest
        .spyOn(discoverServiceMock.core.chrome, 'getActiveSolutionNavId$')
        .mockReturnValue(new BehaviorSubject(SolutionType.Search));
    });

    afterAll(() => {
      jest.resetAllMocks();
    });

    it('should resolve root profile on init', async () => {
      const resolveRootProfileSpy = jest.spyOn(
        discoverServiceMock.profilesManager,
        'resolveRootProfile'
      );
      runtimeState = getInitialRuntimeState();
      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete

      expect(resolveRootProfileSpy).toHaveBeenCalledWith({ solutionNavId: SolutionType.Search });
      resolveRootProfileSpy.mockClear();
      expect(resolveRootProfileSpy).not.toHaveBeenCalled();
    });

    it('should allow overriding the solutionNavId used to resolve the root profile', async () => {
      const resolveRootProfileSpy = jest.spyOn(
        discoverServiceMock.profilesManager,
        'resolveRootProfile'
      );
      runtimeState = {
        ...getInitialRuntimeState(),
        nonPersistedDisplayOptions: {
          solutionNavIdOverride: 'search' as const,
        },
      };
      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete
      expect(resolveRootProfileSpy).toHaveBeenCalledWith({
        solutionNavId: 'search',
      });
    });

    it('should resolve data source profile when fetching', async () => {
      const scopedProfilesManager = discoverServiceMock.profilesManager.createScopedProfilesManager(
        {
          scopedEbtManager: discoverServiceMock.ebtManager.createScopedEBTManager(),
          toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
        }
      );
      const resolveDataSourceProfileSpy = jest.spyOn(
        scopedProfilesManager,
        'resolveDataSourceProfile'
      );
      jest
        .spyOn(discoverServiceMock.profilesManager, 'createScopedProfilesManager')
        .mockReturnValueOnce(scopedProfilesManager);
      runtimeState = getInitialRuntimeState();
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete

      await waitFor(() => {
        expect(resolveDataSourceProfileSpy).toHaveBeenCalledWith({
          dataSource: createDataViewDataSource({ dataViewId: dataViewMock.id! }),
          dataView: dataViewMock,
          query: api.savedSearch$.getValue().searchSource.getField('query'),
        });
      });
      resolveDataSourceProfileSpy.mockClear();
      expect(resolveDataSourceProfileSpy).not.toHaveBeenCalled();

      // trigger a refetch
      dashboadFilters.next([{ meta: {} }]);

      await waitFor(() => {
        expect(resolveDataSourceProfileSpy).toHaveBeenCalled();
      });
    });

    it('should pass cell renderers from profile', async () => {
      const { search, resolveSearch } = createSearchFnMock(1);
      runtimeState = getInitialRuntimeState({
        searchMock: search,
        tab: { ...classicTab, column_order: ['rootProfile', 'message', 'extension'] },
      });
      const { Component, api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick(); // wait for build to complete

      const discoverComponent = render(<Component />);

      // wait for data fetching
      expect(api.dataLoading$.getValue()).toBe(true);
      resolveSearch();
      await waitOneTick();
      expect(api.dataLoading$.getValue()).toBe(false);

      await waitFor(() => {
        const discoverGridComponent = discoverComponent.queryByTestId('discoverDocTable');
        expect(discoverGridComponent).toBeInTheDocument();
        expect(discoverComponent.queryByText('data-source-profile')).toBeInTheDocument();
      });
    });

    it('should provide an in-memory profile state toolkit', async () => {
      let capturedToolkit: ContextAwarenessToolkit | undefined;
      const originalCreateScopedProfilesManager =
        discoverServiceMock.profilesManager.createScopedProfilesManager.bind(
          discoverServiceMock.profilesManager
        );

      if (!discoverServiceMock.profileStateRegistry.hasDefinition(TEST_PROFILE_STATE_DEF)) {
        discoverServiceMock.profileStateRegistry.registerDefinition(TEST_PROFILE_STATE_DEF);
      }

      jest
        .spyOn(discoverServiceMock.profilesManager, 'createScopedProfilesManager')
        .mockImplementationOnce((args) => {
          capturedToolkit = args.toolkit;
          return originalCreateScopedProfilesManager(args);
        });

      runtimeState = getInitialRuntimeState();

      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      if (!capturedToolkit) {
        throw new Error('Expected search embeddable to create a scoped profiles manager.');
      }

      const stateAdapter = capturedToolkit.getStateAdapter(TEST_PROFILE_STATE_DEF);
      expect(stateAdapter.getState()).toEqual(TEST_PROFILE_STATE_DEF.defaultState);

      stateAdapter.setState({ ...TEST_PROFILE_STATE_DEF.defaultState, uiValue: 'primary' });
      stateAdapter.updateState({ uiValue: 'success' });

      expect(stateAdapter.getState()).toEqual({
        ...TEST_PROFILE_STATE_DEF.defaultState,
        uiValue: 'success',
      });
    });

    it('should initialize profile state from the runtime tab state', async () => {
      let capturedToolkit: ContextAwarenessToolkit | undefined;
      const originalCreateScopedProfilesManager =
        discoverServiceMock.profilesManager.createScopedProfilesManager.bind(
          discoverServiceMock.profilesManager
        );

      discoverServiceMock.profileStateRegistry = createProfileStateRegistry();

      jest
        .spyOn(discoverServiceMock.profilesManager, 'createScopedProfilesManager')
        .mockImplementationOnce((args) => {
          capturedToolkit = args.toolkit;
          return originalCreateScopedProfilesManager(args);
        });

      const tabTypeState: DiscoverSessionTabTypeState = {
        type: DiscoverTabType.Metrics,
        dimensions: ['host.name'],
        searchTerm: 'cpu',
        counterAggregation: 'max',
        gaugeAggregation: 'avg',
        histogramPercentile: 'p99',
      };
      runtimeState = getInitialRuntimeState({ tab: getEsqlTab(tabTypeState) });

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      if (!capturedToolkit) {
        throw new Error('Expected search embeddable to create a scoped profiles manager.');
      }

      expect(capturedToolkit.getStateAdapter(METRICS_STATE_DEF).getState()).toEqual({
        ...METRICS_STATE_DEF.defaultState,
        dimensions: ['host.name'],
        searchTerm: 'cpu',
        counterAggregation: 'max',
        gaugeAggregation: 'avg',
        histogramPercentile: 'p99',
      });
      expect(api.savedSearch$.getValue().tabTypeState).toEqual(tabTypeState);
    });

    it('should not expose addFilter through the toolkit when filters are disabled', async () => {
      let capturedToolkit: ContextAwarenessToolkit | undefined;
      const originalCreateScopedProfilesManager =
        discoverServiceMock.profilesManager.createScopedProfilesManager.bind(
          discoverServiceMock.profilesManager
        );

      jest
        .spyOn(discoverServiceMock.profilesManager, 'createScopedProfilesManager')
        .mockImplementationOnce((args) => {
          capturedToolkit = args.toolkit;
          return originalCreateScopedProfilesManager(args);
        });

      runtimeState = getInitialRuntimeState({
        partialState: {
          nonPersistedDisplayOptions: {
            enableFilters: false,
          },
        },
      });

      await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: { ref_id: 'id', overrides: {} },
        finalizeApi: finalizeApiMock,
        uuid,
        parentApi: mockedDashboardApi,
      });
      await waitOneTick();

      expect(capturedToolkit?.actions.addFilter).toBeUndefined();
    });

    it('retains per-panel time range, View ES|QL query publication, and Open in Discover for by-value ES|QL change-point table panels', async () => {
      deserializeStateSpy.mockRestore();
      jest.mocked(discoverServiceMock.locator.navigate).mockClear();

      const esql =
        'FROM logs-* | STATS `avg_bytes` = AVG(`bytes`) BY bucket = BUCKET(`@timestamp`, 75, ?_tstart, ?_tend) | CHANGE_POINT `avg_bytes` ON bucket';
      const fixedTimeRange: TimeRange = { from: 'now-7d', to: 'now' };
      discoverServiceMock.data.search.searchSource.create = jest
        .fn()
        .mockImplementation(async () => createSearchSourceMock({ query: { esql } }));

      editableDashboardViewMode$.next('view');

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: mockInitializeDrilldownsManager,
        initialState: {
          title: 'Change point: avg(bytes)',
          time_range: fixedTimeRange,
          tabs: [
            {
              type: DiscoverTabType.Default,
              data_source: { type: 'esql', query: esql },
              sort: [],
              column_order: ['type', '_source', 'pvalue'],
              row_height: 3,
            },
          ],
        },
        finalizeApi: finalizeEditableApiMock,
        uuid,
        parentApi: mockedEditableDashboardApi,
      });

      expect(apiPublishesTimeRange(api)).toBe(true);
      expect(api.timeRange$.getValue()).toEqual(fixedTimeRange);

      expect(apiPublishesEsql(api) && apiHasUniqueId(api)).toBe(true);
      expect(api.esql$.getValue()).toEqual([{ esql }]);

      const viewInDiscoverAction = new ViewSavedSearchAction(
        createStartContractMock(),
        discoverServiceMock.locator
      );
      expect(await viewInDiscoverAction.isCompatible({ embeddable: api })).toBe(true);
      await viewInDiscoverAction.execute({ embeddable: api });
      expect(discoverServiceMock.locator.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          columns: ['type', '_source', 'pvalue'],
          query: { esql },
        })
      );
    });
  });
});
