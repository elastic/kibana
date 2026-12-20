/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createDiscoverSessionMock } from '@kbn/saved-search-plugin/common/mocks';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { registerEsqlSourceInDataViewsCache, unregisterFromDataViewsCache } from '@kbn/data-source';
import { createMockDataViewsService } from '@kbn/data-source/src/__mocks__/data_views_service.mock';
import { getDiscoverInternalStateMock } from '../../../../../__mocks__/discover_state.mock';
import {
  getDataViewOfSource,
  getTabDataView,
  internalStateActions,
  selectTabRuntimeState,
  selectTab,
} from '..';
import { createDataViewDataSource } from '../../../../../../common/data_sources';
import { createDiscoverServicesMock } from '../../../../../__mocks__/services';
import { dataViewMock, dataViewMockWithTimeField } from '@kbn/discover-utils/src/__mocks__';
import { savedSearchMock } from '../../../../../__mocks__/saved_search';
import {
  dataViewAdHoc,
  dataViewComplexMock,
  dataViewWithDefaultColumnMock,
} from '../../../../../__mocks__/data_view_complex';
import { getPersistedTabMock, getTabStateMock } from '../__mocks__/internal_state.mocks';
import * as tabStateActions from './tab_state';
import { selectDataSourceProfileId } from '../runtime_state';
import type { Action } from '@kbn/ui-actions-plugin/public';
import { UPDATE_FILTER_REFERENCES_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import { UPDATE_FILTER_REFERENCES_ACTION } from '@kbn/unified-search-plugin/public';

const setup = async ({ dataView = dataViewMockWithTimeField }: { dataView?: DataView } = {}) => {
  const services = createDiscoverServicesMock();
  const toolkit = getDiscoverInternalStateMock({
    services,
    persistedDataViews: [
      dataViewMockWithTimeField,
      dataViewMock,
      dataViewComplexMock,
      dataViewWithDefaultColumnMock,
    ],
  });

  const persistedTab = getPersistedTabMock({
    dataView: dataView.isPersisted() ? dataView : dataViewMockWithTimeField,
    services,
  });

  await toolkit.initializeTabs({
    persistedDiscoverSession: createDiscoverSessionMock({
      id: 'test-session',
      tabs: [persistedTab],
    }),
  });
  await toolkit.initializeSingleTab({ tabId: persistedTab.id });

  if (!dataView.isPersisted()) {
    // Ad-hoc data views can't be stored by ID in a persisted tab, so switch after initialization.
    await toolkit.internalState.dispatch(
      internalStateActions.onDataViewCreated({
        tabId: persistedTab.id,
        nextDataView: dataView,
      })
    );
  }

  return {
    ...toolkit,
    tabId: persistedTab.id,
  };
};

describe('tab_state_data_view actions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('setDataSource', () => {
    it('publishes an EsqlSource with the DataView shim registered for it', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const esqlSource = createMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
      const shim = await registerEsqlSourceInDataViewsCache(
        createMockDataViewsService(),
        esqlSource
      );

      internalState.dispatch(internalStateActions.setDataSource({ tabId, dataSource: esqlSource }));

      const { currentDataSource$ } = selectTabRuntimeState(runtimeStateManager, tabId);
      expect(currentDataSource$.getValue()).toBe(esqlSource);
      expect(getDataViewOfSource(currentDataSource$.getValue())).toBe(shim);
    });

    it('keeps the DataView of the tab when another tab unregisters the same source', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const esqlSource = createMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
      const shim = await registerEsqlSourceInDataViewsCache(
        createMockDataViewsService(),
        esqlSource
      );
      internalState.dispatch(internalStateActions.setDataSource({ tabId, dataSource: esqlSource }));

      unregisterFromDataViewsCache(esqlSource.id);

      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(shim);
    });

    it('publishes the source again when it gets a new DataView', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const esqlSource = createMockEsqlSource([], [], '@timestamp', 'FROM logs-*');
      await registerEsqlSourceInDataViewsCache(createMockDataViewsService(), esqlSource);
      internalState.dispatch(internalStateActions.setDataSource({ tabId, dataSource: esqlSource }));
      const { currentDataSource$ } = selectTabRuntimeState(runtimeStateManager, tabId);
      const emissions = jest.fn();
      currentDataSource$.subscribe(emissions);
      emissions.mockClear();

      internalState.dispatch(internalStateActions.setDataSource({ tabId, dataSource: esqlSource }));
      expect(emissions).not.toHaveBeenCalled();

      const nextShim = await registerEsqlSourceInDataViewsCache(
        createMockDataViewsService(),
        esqlSource
      );
      internalState.dispatch(internalStateActions.setDataSource({ tabId, dataSource: esqlSource }));

      expect(emissions).toHaveBeenCalledTimes(1);
      const republishedSource = currentDataSource$.getValue();
      expect(republishedSource).not.toBe(esqlSource);
      expect(republishedSource).toMatchObject({
        id: esqlSource.id,
        datasetId: esqlSource.datasetId,
      });
      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(nextShim);
    });

    it('throws for an EsqlSource that was not registered', async () => {
      const { internalState, tabId } = await setup();
      const esqlSource = createMockEsqlSource([], [], '@timestamp', 'FROM unregistered-*');
      (esqlSource as { id: string }).id = 'esql-unregistered';

      expect(() =>
        internalState.dispatch(
          internalStateActions.setDataSource({ tabId, dataSource: esqlSource })
        )
      ).toThrow('ES|QL source esql-unregistered must be registered with resolveEsqlSource');
    });
  });

  describe('publishFetchedEsqlSource', () => {
    const column = (name: string, isNull: boolean): DatatableColumn => ({
      id: name,
      name,
      meta: { type: 'string' },
      isNull,
    });

    const setupEsqlTab = async (resultColumns: DatatableColumn[] = []) => {
      const toolkit = await setup();
      const esqlSource = createMockEsqlSource([], resultColumns, '@timestamp', 'FROM logs-*');
      const shim = await registerEsqlSourceInDataViewsCache(
        createMockDataViewsService(),
        esqlSource
      );
      toolkit.internalState.dispatch(
        internalStateActions.setDataSource({ tabId: toolkit.tabId, dataSource: esqlSource })
      );
      const { currentDataSource$ } = selectTabRuntimeState(
        toolkit.runtimeStateManager,
        toolkit.tabId
      );
      return { ...toolkit, esqlSource, shim, currentDataSource$ };
    };

    it('publishes the fetched source when it marks columns as empty', async () => {
      const { internalState, tabId, esqlSource, shim, currentDataSource$ } = await setupEsqlTab();
      const fetchedSource = esqlSource.withColumns([column('host', false), column('empty', true)]);

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      const published = currentDataSource$.getValue();
      expect(published).toBe(fetchedSource);
      expect(getDataViewOfSource(published)).toBe(shim);
    });

    it('publishes again when the empty columns change', async () => {
      const { internalState, tabId, esqlSource, currentDataSource$ } = await setupEsqlTab([
        column('host', false),
        column('empty', true),
      ]);
      const fetchedSource = esqlSource.withColumns([column('host', false), column('empty', false)]);

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      expect(currentDataSource$.getValue()).toBe(fetchedSource);
    });

    it('publishes the fetched source when the current one has no columns', async () => {
      const { internalState, tabId, esqlSource, shim, currentDataSource$ } = await setupEsqlTab();
      const fetchedSource = esqlSource.withColumns([column('host', false)]);

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      const published = currentDataSource$.getValue();
      expect(published).toBe(fetchedSource);
      expect(getDataViewOfSource(published)).toBe(shim);
    });

    it('does not publish when no column is empty', async () => {
      const { internalState, tabId, esqlSource, currentDataSource$ } = await setupEsqlTab([
        column('host', false),
      ]);
      const fetchedSource = esqlSource.withColumns([column('host', false)]);
      const emissions = jest.fn();
      currentDataSource$.subscribe(emissions);
      emissions.mockClear();

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      expect(emissions).not.toHaveBeenCalled();
      expect(currentDataSource$.getValue()).toBe(esqlSource);
    });

    it('does not publish when the empty columns are unchanged', async () => {
      const { internalState, tabId, esqlSource, currentDataSource$ } = await setupEsqlTab([
        column('host', false),
        column('empty', true),
      ]);
      const fetchedSource = esqlSource.withColumns([column('host', false), column('empty', true)]);
      const emissions = jest.fn();
      currentDataSource$.subscribe(emissions);
      emissions.mockClear();

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      expect(emissions).not.toHaveBeenCalled();
    });

    it('keeps the pinned DataView when another tab unregistered the source', async () => {
      const { internalState, tabId, esqlSource, shim, currentDataSource$ } = await setupEsqlTab();
      unregisterFromDataViewsCache(esqlSource.id);
      const fetchedSource = esqlSource.withColumns([column('empty', true)]);

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: fetchedSource })
      );

      const published = currentDataSource$.getValue();
      expect(published).toBe(fetchedSource);
      expect(getDataViewOfSource(published)).toBe(shim);
    });

    it('does not publish a source of another query', async () => {
      const { internalState, tabId, esqlSource, currentDataSource$ } = await setupEsqlTab();
      const otherSource = esqlSource.withColumns([column('empty', true)]);
      (otherSource as { id: string }).id = 'another-esql-source';

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: otherSource })
      );

      expect(currentDataSource$.getValue()).toBe(esqlSource);
    });

    it('does not publish over a classic data view source', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const { currentDataSource$ } = selectTabRuntimeState(runtimeStateManager, tabId);
      const dataViewSource = currentDataSource$.getValue();
      const esqlSource = createMockEsqlSource([], [column('empty', true)], '@timestamp');

      internalState.dispatch(
        internalStateActions.publishFetchedEsqlSource({ tabId, dataSource: esqlSource })
      );

      expect(currentDataSource$.getValue()).toBe(dataViewSource);
    });
  });

  describe('setDataView', () => {
    it('reuses the existing DataViewSource when setDataView is called with the same DataView', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const currentDataSource$ = selectTabRuntimeState(
        runtimeStateManager,
        tabId
      ).currentDataSource$;
      const existing = currentDataSource$.getValue();
      const dataView = getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId));

      internalState.dispatch(
        internalStateActions.setDataView({
          tabId,
          dataView: dataView!,
        })
      );

      expect(currentDataSource$.getValue()).toBe(existing);
    });
  });

  describe('assignNextDataView', () => {
    it('should update data view', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      jest.spyOn(internalStateActions, 'pauseAutoRefreshInterval');

      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(
        dataViewMockWithTimeField
      );

      internalState.dispatch(
        internalStateActions.assignNextDataView({
          tabId,
          dataView: dataViewMock,
        })
      );

      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(dataViewMock);
      expect(internalStateActions.pauseAutoRefreshInterval).toHaveBeenCalledWith({
        tabId,
        dataSource: expect.objectContaining({ kind: 'index-pattern', id: dataViewMock.id }),
      });
    });
  });

  describe('changeDataView', () => {
    const setupTestParams = async (dataView: DataView) => {
      const services = createDiscoverServicesMock();
      const toolkit = getDiscoverInternalStateMock({
        services,
        persistedDataViews: [
          savedSearchMock.searchSource.getField('index')!,
          dataViewMockWithTimeField,
          dataViewMock,
          dataViewComplexMock,
          dataViewWithDefaultColumnMock,
        ],
      });

      const persistedTab = getPersistedTabMock({
        dataView: savedSearchMock.searchSource.getField('index')!,
        services,
      });

      await toolkit.initializeTabs({
        persistedDiscoverSession: createDiscoverSessionMock({
          id: 'test-session',
          tabs: [persistedTab],
        }),
      });
      await toolkit.initializeSingleTab({ tabId: persistedTab.id });

      const getDataView = jest.spyOn(services.dataViews, 'get').mockResolvedValue(dataView);

      return {
        services,
        internalState: toolkit.internalState,
        runtimeStateManager: toolkit.runtimeStateManager,
        injectCurrentTab: toolkit.injectCurrentTab,
        getCurrentTab: toolkit.getCurrentTab,
        getDataView,
      };
    };

    it('should set the right app state when a valid data view (which includes the preconfigured default column) to switch to is given', async () => {
      const params = await setupTestParams(dataViewWithDefaultColumnMock);
      const promise = params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: dataViewWithDefaultColumnMock.id!,
        })
      );
      expect(params.getCurrentTab().isDataViewLoading).toBe(true);
      await promise;
      expect(params.getCurrentTab().appState.columns).toEqual(['default_column']);
      expect(params.getCurrentTab().appState.dataSource).toEqual(
        createDataViewDataSource({
          dataViewId: 'data-view-with-user-default-column-id',
        })
      );
      expect(params.getCurrentTab().appState.sort).toEqual([['@timestamp', 'desc']]);
      expect(params.getCurrentTab().isDataViewLoading).toBe(false);
    });

    it('should reset profile fields without syncing snapshots when switching data view', async () => {
      const params = await setupTestParams(dataViewComplexMock);
      const profileId = selectDataSourceProfileId(
        params.runtimeStateManager,
        params.getCurrentTab().id
      );
      const previousSnapshot =
        params.getCurrentTab().profileAppStateDefaults.snapshotsByProfileId[profileId];
      const previousResetId = params.getCurrentTab().profileAppStateDefaults.resetId;

      await params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: dataViewComplexMock.id!,
        })
      );

      expect(params.getCurrentTab().profileAppStateDefaults.fieldsToReset).toBe('all');
      expect(params.getCurrentTab().profileAppStateDefaults.resetId).not.toBe(previousResetId);
      expect(params.getCurrentTab().profileAppStateDefaults.snapshotsByProfileId[profileId]).toBe(
        previousSnapshot
      );
    });

    it('should set the right app state when a valid data view to switch to is given', async () => {
      const params = await setupTestParams(dataViewComplexMock);
      const promise = params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: dataViewComplexMock.id!,
        })
      );
      expect(params.getCurrentTab().isDataViewLoading).toBe(true);
      await promise;
      expect(params.getCurrentTab().appState.columns).toEqual([]);
      expect(params.getCurrentTab().appState.dataSource).toEqual(
        createDataViewDataSource({
          dataViewId: 'data-view-with-various-field-types-id',
        })
      );
      expect(params.getCurrentTab().appState.sort).toEqual([['data', 'desc']]);
      expect(params.getCurrentTab().isDataViewLoading).toBe(false);
    });

    it('should not set the app state when an invalid data view to switch to is given', async () => {
      const params = await setupTestParams(dataViewComplexMock);
      params.getDataView.mockRejectedValueOnce(new Error('Data view not found'));
      const previousAppState = params.getCurrentTab().appState;
      const promise = params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: 'data-view-with-various-field-types',
        })
      );
      expect(params.getCurrentTab().isDataViewLoading).toBe(true);
      await promise;
      expect(params.getCurrentTab().appState).toBe(previousAppState);
      expect(params.getCurrentTab().isDataViewLoading).toBe(false);
    });

    it('should call setProfileAppStateDefaultFieldsToReset correctly when switching data view', async () => {
      const params = await setupTestParams(dataViewComplexMock);
      expect(params.getCurrentTab().profileAppStateDefaults.fieldsToReset).toBe('none');
      await params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: dataViewComplexMock.id!,
        })
      );
      expect(params.getCurrentTab().profileAppStateDefaults.fieldsToReset).toBe('all');
    });

    it('should clear an unresolved expanded document reference when switching data view', async () => {
      const params = await setupTestParams(dataViewComplexMock);
      params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.updateAppState)({
          appState: { expandedDoc: { id: 'missing-document', index: 'missing-index' } },
        })
      );

      expect(params.getCurrentTab().expandedDoc).toBeUndefined();
      expect(params.getCurrentTab().appState.expandedDoc).toBeDefined();

      await params.internalState.dispatch(
        params.injectCurrentTab(internalStateActions.changeDataView)({
          dataViewOrDataViewId: dataViewComplexMock.id!,
        })
      );

      expect(params.getCurrentTab().expandedDoc).toBeUndefined();
      expect(params.getCurrentTab().appState.expandedDoc).toBeUndefined();
    });
  });

  describe('onDataViewCreated', () => {
    test('onDataViewCreated - persisted data view', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(
        dataViewMockWithTimeField
      );
      await internalState.dispatch(
        internalStateActions.onDataViewCreated({
          tabId,
          nextDataView: dataViewComplexMock,
        })
      );
      expect(selectTab(internalState.getState(), tabId).appState.dataSource).toEqual(
        createDataViewDataSource({ dataViewId: dataViewComplexMock.id! })
      );
    });

    test('onDataViewCreated - ad-hoc data view', async () => {
      const { internalState, tabId, runtimeStateManager, services } = await setup();
      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))).toBe(
        dataViewMockWithTimeField
      );
      jest
        .spyOn(services.dataViews, 'get')
        .mockImplementationOnce((id) =>
          id === dataViewAdHoc.id ? Promise.resolve(dataViewAdHoc) : Promise.reject()
        );
      await internalState.dispatch(
        internalStateActions.onDataViewCreated({
          tabId,
          nextDataView: dataViewAdHoc,
        })
      );
      // Verify the ad-hoc data view was added to the runtime state
      const adHocDataViews = runtimeStateManager.adHocDataViews$.getValue();
      expect(adHocDataViews.map((dv) => dv.id)).toContain(dataViewAdHoc.id);
      // Verify the app state was updated with the new data source
      expect(selectTab(internalState.getState(), tabId).appState.dataSource).toEqual(
        createDataViewDataSource({ dataViewId: dataViewAdHoc.id! })
      );
      const { currentDataSource$ } = selectTabRuntimeState(runtimeStateManager, tabId);
      expect(getDataViewOfSource(currentDataSource$.getValue())?.id).toBe(dataViewAdHoc.id);
    });
  });

  describe('onDataViewEdited', () => {
    test('onDataViewEdited - persisted data view', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const fetchDataSpy = jest.spyOn(tabStateActions, 'fetchData');

      const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tabId);
      expect(getTabDataView(tabRuntimeState)).toEqual(dataViewMockWithTimeField);
      await internalState.dispatch(
        internalStateActions.onDataViewEdited({
          tabId,
          editedDataView: dataViewMockWithTimeField,
        })
      );
      const dataViewAfter = getTabDataView(tabRuntimeState);
      expect(dataViewAfter).not.toEqual(dataViewMockWithTimeField);
      expect(dataViewAfter?.id).toBe(dataViewMockWithTimeField.id);
      expect(fetchDataSpy).toHaveBeenCalledWith({ tabId });
    });

    test('onDataViewEdited - ad-hoc data view', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      const fetchDataSpy = jest.spyOn(tabStateActions, 'fetchData');

      await internalState.dispatch(
        internalStateActions.onDataViewCreated({
          tabId,
          nextDataView: dataViewAdHoc,
        })
      );
      const previousId = dataViewAdHoc.id;
      await internalState.dispatch(
        internalStateActions.onDataViewEdited({
          tabId,
          editedDataView: dataViewAdHoc,
        })
      );
      expect(getTabDataView(selectTabRuntimeState(runtimeStateManager, tabId))?.id).not.toBe(
        previousId
      );
      expect(fetchDataSpy).toHaveBeenCalledWith({ tabId });
    });
  });

  describe('createAndAppendAdHocDataView', () => {
    test('should create a new data view and append to the ad-hoc data view list', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup();
      await internalState.dispatch(
        internalStateActions.createAndAppendAdHocDataView({
          tabId,
          dataViewSpec: { title: 'ad-hoc' },
        })
      );
      expect(selectTab(internalState.getState(), tabId).appState.dataSource).toEqual(
        createDataViewDataSource({ dataViewId: 'ad-hoc-id' })
      );
      expect(runtimeStateManager.adHocDataViews$.getValue()[0].id).toBe('ad-hoc-id');
    });
  });

  describe('updateAdHocDataViewId', () => {
    it('should generate new ID and create new data view', async () => {
      const { internalState, tabId, services } = await setup({ dataView: dataViewAdHoc });

      const createSpy = jest.mocked(services.dataViews.create);
      createSpy.mockClear();

      const result = await internalState.dispatch(
        internalStateActions.updateAdHocDataViewId({
          tabId,
          editedDataView: dataViewAdHoc,
        })
      );

      expect(createSpy).toHaveBeenCalled();
      expect(result?.id).not.toBe(dataViewAdHoc.id);
    });

    it('should update filter references to new data view ID', async () => {
      const { internalState, tabId, services } = await setup({ dataView: dataViewAdHoc });

      const mockExecute = jest.fn();
      jest
        .mocked(services.uiActions.getAction)
        .mockResolvedValue({ execute: mockExecute } as unknown as Action<object, object>);

      const result = await internalState.dispatch(
        internalStateActions.updateAdHocDataViewId({
          tabId,
          editedDataView: dataViewAdHoc,
        })
      );

      expect(services.uiActions.getTrigger).toHaveBeenCalledWith(UPDATE_FILTER_REFERENCES_TRIGGER);
      expect(services.uiActions.getAction).toHaveBeenCalledWith(UPDATE_FILTER_REFERENCES_ACTION);
      expect(mockExecute).toHaveBeenCalledWith(
        expect.objectContaining({
          fromDataView: dataViewAdHoc.id,
          toDataView: result?.id,
        })
      );
    });

    it('should replace data view when used in single tab', async () => {
      const { internalState, tabId, runtimeStateManager } = await setup({
        dataView: dataViewAdHoc,
      });

      const previousId = dataViewAdHoc.id;

      await internalState.dispatch(
        internalStateActions.updateAdHocDataViewId({
          tabId,
          editedDataView: dataViewAdHoc,
        })
      );

      const adHocDataViews = runtimeStateManager.adHocDataViews$.getValue();
      expect(adHocDataViews).toHaveLength(1);
      expect(adHocDataViews[0].id).not.toBe(previousId);
    });

    it('should append data view when used in multiple tabs', async () => {
      const { internalState, tabId, runtimeStateManager, addNewTab, initializeSingleTab } =
        await setup({ dataView: dataViewAdHoc });

      // Add a second tab with the same ad-hoc data view to simulate multi-tab usage
      await addNewTab({ tab: getTabStateMock({ id: 'second-tab' }) });
      await initializeSingleTab({ tabId: 'second-tab' });
      internalState.dispatch(
        internalStateActions.assignNextDataView({ tabId: 'second-tab', dataView: dataViewAdHoc })
      );

      const adHocDataViewsBefore = runtimeStateManager.adHocDataViews$.getValue();
      expect(adHocDataViewsBefore).toHaveLength(1);

      await internalState.dispatch(
        internalStateActions.updateAdHocDataViewId({
          tabId,
          editedDataView: dataViewAdHoc,
        })
      );

      // Multi-tab: new data view is appended rather than replacing the old one
      const adHocDataViewsAfter = runtimeStateManager.adHocDataViews$.getValue();
      expect(adHocDataViewsAfter).toHaveLength(2);
      expect(adHocDataViewsAfter[0].id).toBe(dataViewAdHoc.id);
      expect(adHocDataViewsAfter[1].id).not.toBe(dataViewAdHoc.id);
    });

    it('should be no-op for persisted data views', async () => {
      const { internalState, tabId, services } = await setup();
      // setup() initializes with dataViewMockWithTimeField which is persisted

      const createSpy = jest.mocked(services.dataViews.create);
      createSpy.mockClear();

      const result = await internalState.dispatch(
        internalStateActions.updateAdHocDataViewId({
          tabId,
          editedDataView: dataViewMockWithTimeField,
        })
      );

      expect(result).toBeUndefined();
      expect(createSpy).not.toHaveBeenCalled();
    });
  });
});
