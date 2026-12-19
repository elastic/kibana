/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { ControlValuesSource, DEFAULT_DSL_OPTIONS_LIST_STATE } from '@kbn/controls-constants';
import type { DataView } from '@kbn/data-views-plugin/common';
import { createStubDataView } from '@kbn/data-views-plugin/common/data_view.stub';
import { render, waitFor } from '@testing-library/react';

import { coreServices, dataViewsService } from '../../../services/kibana_services';
import { getMockedFinalizeApi } from '../../mocks/control_mocks';
import { getOptionsListControlFactory } from './get_options_list_control_factory';
import type { DataControlState, OptionsListDSLControlState } from '@kbn/controls-schemas';
import { optionsListDSLControlSchema } from '@kbn/controls-schemas';
import { Subject, firstValueFrom, of } from 'rxjs';
import { EsqlSource } from '@kbn/data-source';
import type { FilterableSource } from '@kbn/data-source';
import type { OptionsListControlApi } from './types';

interface EditorParams {
  initialState: Partial<OptionsListDSLControlState>;
  onUpdate: (state: Partial<OptionsListDSLControlState>) => void;
}
const mockOpenDataControlEditor = jest.fn<void, [EditorParams]>();
jest.mock('../open_data_control_editor', () => ({
  openDataControlEditor: (params: EditorParams) => mockOpenDataControlEditor(params),
}));
const getEditorParams = (): EditorParams => {
  const params = mockOpenDataControlEditor.mock.lastCall?.[0];
  if (!params) throw new Error('The editor was not opened');
  return params;
};

const mockGetESQLSingleColumnValues = jest.fn();
jest.mock('../../../../common/options_list/get_esql_single_column_values', () => {
  const fn = (...args: unknown[]) => mockGetESQLSingleColumnValues(...args);
  fn.isSuccess = (result: unknown) => !!result && 'column' in (result as Record<string, unknown>);
  fn.isMultiColumnError = () => false;
  fn.hasNoResults = () => false;
  fn.isNumericResult = () => false;
  return { getESQLSingleColumnValues: fn };
});

describe('Options List Control Api', () => {
  const uuid = 'myControl1';
  const factory = getOptionsListControlFactory();
  const finalizeApi = getMockedFinalizeApi(uuid, factory);

  const getDataView = async (id: string): Promise<DataView> => {
    if (id !== 'myDataViewId') {
      throw new Error(`Simulated error: no data view found for id ${id}`);
    }
    const stubDataView = createStubDataView({
      spec: {
        id: 'myDataViewId',
        fields: {
          myFieldName: {
            name: 'myFieldName',
            customLabel: 'My field name',
            type: 'string',
            esTypes: ['keyword'],
            aggregatable: true,
            searchable: true,
          },
        },
        title: 'logstash-*',
        timeFieldName: '@timestamp',
      },
    });
    stubDataView.getFormatterForField = jest.fn().mockImplementation(() => {
      return {
        convertToText: (value: string) => `${value}:formatted`,
        toJSON: (value: any) => JSON.stringify(value),
      };
    });
    return stubDataView;
  };

  describe('initialization', () => {
    let dataviewDelayPromise: Promise<void> | undefined;

    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(async (id: string) => {
        if (dataviewDelayPromise) await dataviewDelayPromise;
        return getDataView(id);
      });
    });

    it('returns api immediately when no initial selections are configured', async () => {
      let resolveDataView: (() => void) | undefined;
      let apiReturned = false;
      dataviewDelayPromise = new Promise((res) => (resolveDataView = res));
      (async () => {
        await factory.buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: {
            ...DEFAULT_DSL_OPTIONS_LIST_STATE,
            data_view_id: 'myDataViewId',
            field_name: 'myFieldName',
          } as OptionsListDSLControlState,
          finalizeApi,
          uuid,
          parentApi: {},
        });
        apiReturned = true;
      })();
      await new Promise((r) => setTimeout(r, 1));
      expect(apiReturned).toBe(true);
      resolveDataView?.();
      dataviewDelayPromise = undefined;
    });

    it('waits until data view is available before returning api when initial selections are configured', async () => {
      let resolveDataView: (() => void) | undefined;
      let apiReturned = false;
      dataviewDelayPromise = new Promise((res) => (resolveDataView = res));
      (async () => {
        await factory.buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: {
            ...DEFAULT_DSL_OPTIONS_LIST_STATE,
            data_view_id: 'myDataViewId',
            field_name: 'myFieldName',
            selected_options: ['cool', 'test'],
          } as OptionsListDSLControlState,
          finalizeApi,
          uuid,
          parentApi: {},
        });
        apiReturned = true;
      })();

      // even after 10ms the API should not have returned yet because the data view was not available
      await new Promise((r) => setTimeout(r, 10));
      expect(apiReturned).toBe(false);

      // resolve the data view and ensure the api returns
      resolveDataView?.();
      await new Promise((r) => setTimeout(r, 10));
      expect(apiReturned).toBe(true);
      dataviewDelayPromise = undefined;
    });
  });

  describe('when the state has no title', () => {
    const buildWithoutTitle = () =>
      factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });

    test('renders the control, titled with the field label', async () => {
      const { api, Component } = await buildWithoutTitle();
      const { findByTestId, findByText } = render(<Component />);

      await findByTestId(`optionsList-control-${uuid}`);
      expect(api.title$.value).toBeUndefined();
      await findByText('My field name');
    });
  });

  describe('appliedFilters$', () => {
    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(getDataView);
    });

    test('should not set appliedFilters$ when selectedOptions is not provided', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(api.appliedFilters$.value).toBeUndefined();
    });

    test('should set appliedFilters$ when selectedOptions is provided', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          selected_options: ['cool', 'test'],
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(api.appliedFilters$.value).toEqual([
        {
          meta: {
            controlledBy: 'myControl1',
            index: 'myDataViewId',
            key: 'myFieldName',
            params: ['cool', 'test'],
            type: 'phrases',
          },
          query: {
            bool: {
              minimum_should_match: 1,
              should: [
                {
                  match_phrase: {
                    myFieldName: 'cool',
                  },
                },
                {
                  match_phrase: {
                    myFieldName: 'test',
                  },
                },
              ],
            },
          },
        },
      ]);
    });

    test('should set appliedFilters$ when exists is selected', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          exists_selected: true,
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(api.appliedFilters$.value).toEqual([
        {
          meta: {
            controlledBy: 'myControl1',
            index: 'myDataViewId',
            key: 'myFieldName',
          },
          query: {
            exists: {
              field: 'myFieldName',
            },
          },
        },
      ]);
    });

    test('should set appliedFilters$ when exclude is selected', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          exists_selected: true,
          exclude: true,
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(api.appliedFilters$.value).toEqual([
        {
          meta: {
            controlledBy: 'myControl1',
            index: 'myDataViewId',
            key: 'myFieldName',
            negate: true,
          },
          query: {
            exists: {
              field: 'myFieldName',
            },
          },
        },
      ]);
    });

    test('should set appliedFilters$ when option is selected', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      api.setSelectedOptions(['woof']);
      await waitFor(() => {
        expect(api.appliedFilters$.value).toEqual([
          {
            meta: { controlledBy: uuid, index: 'myDataViewId', key: 'myFieldName' },
            query: {
              match_phrase: {
                myFieldName: 'woof',
              },
            },
          },
        ]);
      });
    });
  });

  describe('required selections', () => {
    let fetchSpy: jest.SpyInstance;

    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(getDataView);
    });

    beforeEach(() => {
      // a failed suggestions request is a blocking error, so make sure requests succeed
      fetchSpy = jest.spyOn(coreServices.http, 'fetch').mockResolvedValue({
        suggestions: [],
        totalCardinality: 0,
      });
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    const buildWithState = (state: Partial<OptionsListDSLControlState>) =>
      factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          ...state,
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });

    test.each([
      ['required with no selection', { required: true }, true],
      ['required with selected options', { required: true, selected_options: ['a'] }, false],
      ['required with exists selected', { required: true, exists_selected: true }, false],
      ['not required with no selection', { required: false }, false],
    ])('Factory - isAwaitingFilters is correct for %s', (_, state, expected) => {
      expect(factory.isAwaitingFilters?.(state as OptionsListDSLControlState)).toBe(expected);
    });

    test('has a blocking error when the suggestions request fails, so that it is not waited on', async () => {
      fetchSpy.mockRejectedValue(new Error('suggestions failed'));
      const { api } = await buildWithState({ required: true });
      await waitFor(() => expect(api.blockingError$?.value?.message).toBe('suggestions failed'));
    });

    test('clears the blocking error when a later suggestions request succeeds', async () => {
      fetchSpy.mockRejectedValue(new Error('suggestions failed'));
      const reload$ = new Subject<void>();
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: { reload$ },
      });
      await waitFor(() => expect(api.blockingError$?.value?.message).toBe('suggestions failed'));

      // refreshing the dashboard triggers a new request, which succeeds
      fetchSpy.mockResolvedValue({ suggestions: [], totalCardinality: 0 });
      reload$.next();
      await waitFor(() => expect(api.blockingError$?.value).toBeUndefined());
    });
  });

  describe('invalid selections', () => {
    let fetchSpy: jest.SpyInstance;

    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(getDataView);
    });

    beforeEach(() => {
      fetchSpy = jest.spyOn(coreServices.http, 'fetch');
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    test('marks the selections that the response reports as invalid, and clears them when they become valid again', async () => {
      fetchSpy.mockResolvedValue({
        suggestions: [{ value: 'meow', docCount: 3 }],
        totalCardinality: 1,
        invalidSelections: ['bark'],
      });
      const reload$ = new Subject<void>();
      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          selected_options: ['meow', 'bark'],
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: { reload$ },
      });
      const { findByTestId, queryByTestId } = render(<Component />);

      // e.g. the dashboard query now excludes bark, so only the selection of bark is invalid
      await findByTestId(`optionsList__invalidSelectionsToken-${uuid}`);

      // e.g. the dashboard query changes back, and every selection is valid again
      fetchSpy.mockResolvedValue({
        suggestions: [
          { value: 'meow', docCount: 3 },
          { value: 'bark', docCount: 3 },
        ],
        totalCardinality: 2,
        invalidSelections: [],
      });
      reload$.next();
      await waitFor(() =>
        expect(queryByTestId(`optionsList__invalidSelectionsToken-${uuid}`)).not.toBeInTheDocument()
      );
    });
  });

  describe('unsaved changes', () => {
    test('should have unsaved changes when there are changes', async () => {
      const lastSavedState = optionsListDSLControlSchema.parse({
        values_source: ControlValuesSource.FIELD,
        data_view_id: 'oldDataViewId',
        field_name: 'myFieldName',
      });
      const initialState = {
        ...lastSavedState,
        values_source: ControlValuesSource.FIELD,
        data_view_id: 'newDataViewId',
      } as OptionsListDSLControlState;
      const embeddable = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(lastSavedState),
          getLastSavedStateForChild: lastSavedState,
        },
      });
      const hasUnsavedChanges = await firstValueFrom(embeddable.api.hasUnsavedChanges$);
      expect(hasUnsavedChanges).toBe(true);
    });

    test('should not have unsaved changes when there are no changes', async () => {
      const initialState = optionsListDSLControlSchema.parse({
        values_source: ControlValuesSource.FIELD,
        data_view_id: 'myDataViewId',
        field_name: 'myFieldName',
      });
      const embeddable = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(initialState),
          getLastSavedStateForChild: initialState,
        },
      });
      const hasUnsavedChanges = await firstValueFrom(embeddable.api.hasUnsavedChanges$);
      expect(hasUnsavedChanges).toBe(false);
    });
  });

  describe('unsaved changes for sorting and search technique', () => {
    const savedState = optionsListDSLControlSchema.parse({
      values_source: ControlValuesSource.FIELD,
      data_view_id: 'myDataViewId',
      field_name: 'myFieldName',
    });

    const buildControl = async (initialState: OptionsListDSLControlState) => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(savedState),
          getLastSavedStateForChild: () => savedState,
        },
      });
      return api;
    };

    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(getDataView);
    });

    test('has unsaved changes when the sort differs from the last saved sort', async () => {
      const api = await buildControl({
        ...savedState,
        sort: { by: '_key', direction: 'asc' },
      });
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(true);
    });

    test('has no unsaved changes when the sort matches the last saved sort', async () => {
      const api = await buildControl({
        ...savedState,
        sort: { ...DEFAULT_DSL_OPTIONS_LIST_STATE.sort },
      });
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false);
    });

    test('has unsaved changes after the search technique changes, and none after it returns to the saved one', async () => {
      const api = await buildControl(savedState);
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false);

      await api.onEdit();
      const { initialState, onUpdate } = getEditorParams();

      onUpdate({ ...initialState, search_technique: 'prefix' });
      await waitFor(() => expect(api.serializeState().search_technique).toBe('prefix'));
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(true);

      onUpdate({
        ...initialState,
        search_technique: DEFAULT_DSL_OPTIONS_LIST_STATE.search_technique,
      });
      await waitFor(async () => expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false));
    });
  });

  describe('anyStateChange$', () => {
    let embeddableApi: OptionsListControlApi;
    beforeEach((done) => {
      factory
        .buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: optionsListDSLControlSchema.parse({
            data_view_id: 'myDataViewId',
            field_name: 'myFieldName',
          }),
          finalizeApi,
          uuid,
          parentApi: {},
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
          const { title } = embeddableApi.serializeState();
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
  });

  describe('cancelRequests', () => {
    beforeAll(() => {
      dataViewsService.get = jest.fn().mockImplementation(getDataView);
    });

    test('should expose cancelRequests function on api', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(typeof api.cancelRequests).toBe('function');
    });

    test('calling cancelRequests should not throw', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_DSL_OPTIONS_LIST_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as OptionsListDSLControlState,
        finalizeApi,
        uuid,
        parentApi: {},
      });
      expect(() => api.cancelRequests()).not.toThrow();
    });
  });

  describe('clearing the selections', () => {
    const fieldControlState = optionsListDSLControlSchema.parse({
      values_source: ControlValuesSource.FIELD,
      data_view_id: 'savedDataViewId',
      field_name: 'myFieldName',
      selected_options: ['saved option'],
    });
    const queryControlState = optionsListDSLControlSchema.parse({
      values_source: ControlValuesSource.ESQL,
      esql_query: 'FROM logs | KEEP savedColumn',
      selected_options: ['saved option'],
    });

    let forDataset: jest.SpyInstance;
    beforeEach(() => {
      dataViewsService.get = jest
        .fn()
        .mockImplementation(async (id: string) =>
          Object.assign(await getDataView('myDataViewId'), { id })
        );
      const esqlSource: FilterableSource = {
        kind: 'esql',
        id: 'esqlDatasetId',
        title: 'logs',
        fields: [],
        getFieldByName: (name: string) => ({ name, type: 'string' }),
        isTimeBased: () => false,
      };
      forDataset = jest.spyOn(EsqlSource, 'forDataset').mockResolvedValue({
        kind: 'esql',
        toFilterableSource: async () => esqlSource,
      } as unknown as EsqlSource);
      mockGetESQLSingleColumnValues.mockImplementation(async ({ query }: { query: string }) => ({
        values: ['saved option'],
        column: { name: query.includes('savedColumn') ? 'savedColumn' : 'otherColumn' },
      }));
    });
    afterEach(() => {
      forDataset.mockRestore();
    });

    const buildControl = async (
      initialState: OptionsListDSLControlState,
      lastSavedState: OptionsListDSLControlState = initialState
    ) => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi: {
          lastSavedStateForChild$: () => of(lastSavedState),
          getLastSavedStateForChild: () => lastSavedState,
        },
      });
      return api;
    };

    describe('when the editor saves', () => {
      const saveEditor = async (
        state: OptionsListDSLControlState,
        edit: Partial<DataControlState>
      ) => {
        const api = await buildControl(state);
        await api.onEdit();
        const { initialState, onUpdate } = getEditorParams();
        onUpdate({ ...initialState, ...edit });
        // not every edited key is serialized (e.g. `field_name` for a query), so only wait on those that are
        const serializedKeys = Object.keys(api.serializeState());
        const serializedEdit = Object.fromEntries(
          Object.entries(edit).filter(([key]) => serializedKeys.includes(key))
        );
        await waitFor(() => expect(api.serializeState()).toMatchObject(serializedEdit));
        return api;
      };
      const selectedOptions = (api: Awaited<ReturnType<typeof saveEditor>>) =>
        api.serializeState().selected_options;

      test('clears them for another field', async () => {
        const api = await saveEditor(fieldControlState, { field_name: 'otherField' });
        await waitFor(() => expect(selectedOptions(api)).toEqual([]));
      });

      test('clears them for a query that returns another column', async () => {
        const api = await saveEditor(queryControlState, {
          esql_query: 'FROM logs | KEEP otherColumn',
          field_name: 'otherColumn',
        });
        await waitFor(() => expect(selectedOptions(api)).toEqual([]));
      });

      test('keeps them when the source and the field stay the same', async () => {
        const api = await saveEditor(fieldControlState, { title: 'Another title' });
        expect(selectedOptions(api)).toEqual(['saved option']);
      });

      test('keeps them when only the text of the query changes', async () => {
        const api = await saveEditor(queryControlState, {
          esql_query: 'FROM logs | KEEP savedColumn | SORT savedColumn',
        });
        expect(selectedOptions(api)).toEqual(['saved option']);
      });
    });

    describe('when the saved state is restored', () => {
      const resetTo = async (
        initialState: OptionsListDSLControlState,
        lastSavedState: OptionsListDSLControlState
      ) => {
        const api = await buildControl(initialState, lastSavedState);
        await api.applySerializedState(lastSavedState);
        await waitFor(() => expect(api.serializeState()).toMatchObject(lastSavedState));
        return api.serializeState();
      };

      test('keeps the saved selections of a field control whose data view changes', async () => {
        const state = await resetTo(
          { ...fieldControlState, data_view_id: 'otherDataViewId', selected_options: [] },
          fieldControlState
        );

        expect(state).toEqual(
          expect.objectContaining({
            data_view_id: 'savedDataViewId',
            selected_options: ['saved option'],
          })
        );
      });

      test('keeps the saved selections of a query control whose column changes', async () => {
        const state = await resetTo(
          {
            ...queryControlState,
            esql_query: 'FROM logs | KEEP otherColumn',
            selected_options: [],
          },
          queryControlState
        );

        expect(state).toEqual(
          expect.objectContaining({
            esql_query: 'FROM logs | KEEP savedColumn',
            selected_options: ['saved option'],
          })
        );
      });
    });
  });
});
