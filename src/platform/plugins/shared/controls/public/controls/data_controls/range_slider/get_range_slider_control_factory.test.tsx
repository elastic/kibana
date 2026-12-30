/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';

import type { estypes } from '@elastic/elasticsearch';
import type { PublishesUnifiedSearch, PresentationContainer } from '@kbn/presentation-publishing';
import type { Query } from '@testing-library/react';
import { render, waitFor } from '@testing-library/react';
import { DEFAULT_RANGE_SLIDER_STATE } from '@kbn/controls-constants';

import { dataService, dataViewsService } from '../../../services/kibana_services';
import { getMockedFinalizeApi } from '../../mocks/control_mocks';
import { getRangesliderControlFactory } from './get_range_slider_control_factory';
import {
  rangeSliderControlSchema,
  type DataControlState,
  type RangeSliderControlState,
} from '@kbn/controls-schemas';
import { ControlValuesSource } from '@kbn/controls-constants';
import type { Filter, AggregateQuery, TimeRange } from '@kbn/es-query';
import type { RangeSliderControlApi } from './types';
import { EsqlSource } from '@kbn/data-source';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { ISearchOptions } from '@kbn/search-types';

const mockSearchSourceFetch = jest.fn();

interface EditorParams {
  initialState: Partial<DataControlState>;
  onUpdate: (state: Partial<DataControlState>) => void;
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

const DEFAULT_TOTAL_RESULTS = 20;
const DEFAULT_MIN = 0;
const DEFAULT_MAX = 1000;

describe('RangeSliderControlApi', () => {
  const uuid = 'myControl1';

  const dashboardFilters = new BehaviorSubject<Filter[] | undefined>(undefined);
  const mockedDashboardApi = {
    appliedFilters$: dashboardFilters,
    timeRange$: new BehaviorSubject<TimeRange | undefined>(undefined),
    query$: new BehaviorSubject<Query | AggregateQuery | undefined>(undefined),
  } as unknown as PresentationContainer & PublishesUnifiedSearch;

  const parentApi = mockedDashboardApi;
  const factory = getRangesliderControlFactory();
  const finalizeApi = getMockedFinalizeApi(uuid, factory, parentApi);

  let totalResults = DEFAULT_TOTAL_RESULTS;
  let min: estypes.AggregationsSingleMetricAggregateBase['value'] = DEFAULT_MIN;
  let max: estypes.AggregationsSingleMetricAggregateBase['value'] = DEFAULT_MAX;
  dataService.search.searchSource.create = jest.fn().mockImplementation(() => {
    let isAggsRequest = false;
    return {
      setField: (key: string) => {
        if (key === 'aggs') {
          isAggsRequest = true;
        }
      },
      fetch$: (options: ISearchOptions) => {
        mockSearchSourceFetch(options);

        return isAggsRequest
          ? of({
              rawResponse: { aggregations: { minAgg: { value: min }, maxAgg: { value: max } } },
            })
          : of({
              rawResponse: { hits: { total: { value: totalResults } } },
            });
      },
    };
  });

  dataViewsService.get = jest.fn().mockImplementation(async (id: string): Promise<DataView> => {
    if (id !== 'myDataViewId') {
      throw new Error(`no data view found for id ${id}`);
    }
    return {
      id,
      getFieldByName: (fieldName: string) => {
        return [
          {
            displayName: 'My field name',
            name: 'myFieldName',
            type: 'number',
            toSpec: jest.fn(),
          },
          {
            displayName: 'My other field name',
            name: 'myOtherFieldName',
            type: 'number',
            toSpec: jest.fn(),
          },
        ].find((field) => fieldName === field.name);
      },
      getFormatterForField: () => {
        return {
          convertToText: (value: string) => `${value} myUnits`,
        };
      },
    } as unknown as DataView;
  });

  const esqlField = { name: 'myFieldName', type: 'number', aggregatable: true, searchable: true };
  jest.spyOn(EsqlSource, 'forDataset').mockResolvedValue({
    kind: 'esql',
    toFilterableSource: async () => ({
      kind: 'esql',
      id: 'esqlDatasetId',
      title: 'bytes-*',
      fields: [esqlField],
      getFieldByName: (name: string) => (name === esqlField.name ? esqlField : undefined),
      isTimeBased: () => false,
    }),
  } as unknown as EsqlSource);

  beforeEach(() => {
    mockSearchSourceFetch.mockClear();
    totalResults = DEFAULT_TOTAL_RESULTS;
    min = DEFAULT_MIN;
    max = DEFAULT_MAX;
  });

  test('passes updated routing to min/max and validation searches in the same session', async () => {
    const projectRouting$ = new BehaviorSubject<string | undefined>('_alias:project-a');
    const routedParentApi = {
      ...parentApi,
      projectRouting$,
      searchSessionId$: new BehaviorSubject<string | undefined>('slider-session'),
    };
    await factory.buildEmbeddable({
      initializeDrilldownsManager: jest.fn(),
      initialState: {
        ...DEFAULT_RANGE_SLIDER_STATE,
        data_view_id: 'myDataViewId',
        field_name: 'myFieldName',
        value: ['5', '10'],
      } as RangeSliderControlState,
      finalizeApi: getMockedFinalizeApi(uuid, factory, routedParentApi),
      uuid,
      parentApi: routedParentApi,
    });

    const expectSearchesWith = (projectRouting: string) =>
      waitFor(() => {
        const options = {
          abortSignal: expect.anything(),
          sessionId: 'slider-session',
          projectRouting,
        };
        expect(mockSearchSourceFetch).toHaveBeenCalledWith(options);
        expect(mockSearchSourceFetch).toHaveBeenCalledWith({ ...options, legacyHitsTotal: false });
      });

    await expectSearchesWith('_alias:project-a');
    projectRouting$.next('_alias:project-b');
    await expectSearchesWith('_alias:project-b');
  });

  describe('appliedFilters$', () => {
    test('should not set appliedFilters$ when value is not provided', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      expect(api.appliedFilters$.value).toBeUndefined();
    });

    test('should set appliedFilters$ when value is provided', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          value: ['5', '10'],
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      await waitFor(() =>
        expect(api.appliedFilters$.value).toEqual([
          {
            meta: {
              controlledBy: 'myControl1',
              field: 'myFieldName',
              index: 'myDataViewId',
              key: 'myFieldName',
              params: {
                gte: 5,
                lte: 10,
              },
              type: 'range',
            },
            query: {
              range: {
                myFieldName: {
                  gte: 5,
                  lte: 10,
                },
              },
            },
          },
        ])
      );
    });

    test('should apply the saved range of an ES|QL control once its column arrives, before it is built', async () => {
      let resolveQuery: () => void = () => {};
      const queryResolved = new Promise<void>((resolve) => (resolveQuery = resolve));
      (dataService.search.esql as jest.Mock).mockImplementation(async () => {
        await queryResolved;
        return {
          rawResponse: {
            columns: [{ name: 'myFieldName', type: 'long' }],
            values: [[42], [256], [1024]],
          },
        };
      });

      const building = factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          values_source: ControlValuesSource.ESQL,
          esql_query: 'FROM bytes-* | KEEP myFieldName',
          value: ['100', '200'],
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      resolveQuery();
      const { api } = await building;

      expect(api.appliedFilters$.value).toEqual([
        expect.objectContaining({
          query: { range: { myFieldName: { gte: 100, lte: 200 } } },
        }),
      ]);
      expect(api.serializeState().value).toEqual(['100', '200']);
    });

    describe('when the editor saves an ES|QL control', () => {
      const saveEditor = async (edit: Partial<DataControlState>) => {
        (dataService.search.esql as jest.Mock).mockResolvedValue({
          rawResponse: {
            columns: [{ name: 'myFieldName', type: 'long' }],
            values: [[42], [256], [1024]],
          },
        });
        const { api } = await factory.buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: {
            ...DEFAULT_RANGE_SLIDER_STATE,
            values_source: ControlValuesSource.ESQL,
            esql_query: 'FROM bytes-* | KEEP myFieldName',
            value: ['100', '200'],
          } as RangeSliderControlState,
          finalizeApi,
          uuid,
          parentApi,
        });
        await waitFor(() => expect(api.appliedFilters$.value).toBeDefined());

        await api.onEdit();
        const { initialState, onUpdate } = getEditorParams();
        onUpdate({ ...initialState, ...edit });
        await new Promise((resolve) => setTimeout(resolve, 50));
        return api;
      };

      test('should keep the range when only the text of its query changes', async () => {
        const api = await saveEditor({
          esql_query: '// same values\nFROM bytes-* | KEEP myFieldName | SORT myFieldName',
        });

        expect(api.serializeState().value).toEqual(['100', '200']);
        expect(api.appliedFilters$.value).toEqual([
          expect.objectContaining({
            query: { range: { myFieldName: { gte: 100, lte: 200 } } },
          }),
        ]);
      });

      test('should clear the range when its query reads another FROM target', async () => {
        const api = await saveEditor({ esql_query: 'FROM other-* | KEEP myFieldName' });

        expect(api.serializeState().value).toBeUndefined();
        expect(api.appliedFilters$.value).toBeUndefined();
      });
    });

    test('should set blocking error when data view is not found', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'notGonnaFindMeDataView',
          field_name: 'myFieldName',
          value: ['5', '10'],
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      expect(api.blockingError$.value?.message).toEqual(
        'no data view found for id notGonnaFindMeDataView'
      );
      expect(api.appliedFilters$.value).toBeUndefined();
    });
  });

  describe('when the state has no title', () => {
    const buildWithoutTitle = () =>
      factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });

    test('renders the control, titled with the field label', async () => {
      const { api, Component } = await buildWithoutTitle();
      const { findByTestId, findByText } = render(<Component />);

      await findByTestId(`range-slider-control-${uuid}`);
      expect(api.title$.value).toBeUndefined();
      await findByText('My field name');
    });
  });

  describe('isAwaitingFilters', () => {
    const isAwaiting = (state: Partial<RangeSliderControlState>) =>
      factory.isAwaitingFilters?.({
        ...DEFAULT_RANGE_SLIDER_STATE,
        ...state,
      } as RangeSliderControlState);

    test.each<[string, Partial<RangeSliderControlState>, boolean]>([
      ['required with no value', { required: true }, true],
      ['required with an empty range', { required: true, value: ['', ''] }, true],
      ['required with a numeric lower bound', { required: true, value: ['5', ''] }, false],
      ['required with a numeric upper bound', { required: true, value: ['', '10'] }, false],
      ['not required', { required: false, value: ['', ''] }, false],
    ])('when %s', (_title, state, expected) => {
      expect(isAwaiting(state)).toBe(expected);
    });
  });

  describe('selected range has no results', () => {
    test('should display invalid state', async () => {
      totalResults = 0; // simulate no results by returning hits total of zero
      min = null; // simulate no results by returning min aggregation value of null
      max = null; // simulate no results by returning max aggregation value of null
      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          value: ['5', '10'],
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      const { findByTestId } = render(<Component />);
      await waitFor(async () => {
        await findByTestId('range-slider-control-invalid-append-myControl1');
      });
    });
  });

  describe('min max', () => {
    test('bounds inputs should display min and max placeholders when there is no selected range', async () => {
      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      const { findByTestId } = render(<Component />);
      await waitFor(async () => {
        const minInput = await findByTestId('rangeSlider__lowerBoundFieldNumber');
        expect(minInput).toHaveAttribute('placeholder', String(DEFAULT_MIN));
        const maxInput = await findByTestId('rangeSlider__upperBoundFieldNumber');
        expect(maxInput).toHaveAttribute('placeholder', String(DEFAULT_MAX));
      });
    });

    test('fetches min/max from ES|QL when values_source is esql', async () => {
      (dataService.search.esql as jest.Mock).mockResolvedValue({
        rawResponse: {
          columns: [{ name: 'myFieldName', type: 'long' }],
          values: [[42], [256], [1024]],
        },
      });

      const routedParentApi = {
        ...parentApi,
        projectRouting$: new BehaviorSubject<string | undefined>('_alias:project-a'),
        searchSessionId$: new BehaviorSubject<string | undefined>('esql-session'),
      };
      const { Component } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          values_source: ControlValuesSource.ESQL,
          esql_query: 'FROM bytes-* | KEEP bytes',
        } as RangeSliderControlState,
        finalizeApi: getMockedFinalizeApi(uuid, factory, routedParentApi),
        uuid,
        parentApi: routedParentApi,
      });
      const { findByTestId } = render(<Component />);
      await waitFor(async () => {
        expect(await findByTestId('rangeSlider__lowerBoundFieldNumber')).toHaveAttribute(
          'placeholder',
          '42'
        );
        expect(await findByTestId('rangeSlider__upperBoundFieldNumber')).toHaveAttribute(
          'placeholder',
          '1024'
        );
      });
      expect(dataService.search.esql).toHaveBeenCalledWith(
        expect.objectContaining({ projectRouting: '_alias:project-a' }),
        expect.objectContaining({ sessionId: 'esql-session' })
      );
    });
  });

  describe('step state', () => {
    test('default value provided when state.step is undefined', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      const serializedState = api.serializeState() as RangeSliderControlState;
      expect(serializedState.step).toBe(1);
    });

    test('retains value from initial state', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
          step: 1024,
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      const serializedState = api.serializeState() as RangeSliderControlState;
      expect(serializedState.step).toBe(1024);
    });
  });

  describe('unsaved changes', () => {
    test('should have unsaved changes when there are changes', async () => {
      const lastSavedState = rangeSliderControlSchema.parse({
        values_source: ControlValuesSource.FIELD,
        data_view_id: 'oldDataViewId',
        field_name: 'myFieldName',
      });
      const initialState = {
        ...lastSavedState,
        values_source: ControlValuesSource.FIELD,
        data_view_id: 'newDataViewId',
      } as RangeSliderControlState;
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
      const initialState = rangeSliderControlSchema.parse({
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

  describe('selected range', () => {
    const savedState = rangeSliderControlSchema.parse({
      values_source: ControlValuesSource.FIELD,
      data_view_id: 'myDataViewId',
      field_name: 'myFieldName',
    });

    const buildWithSelection = () =>
      factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: { ...savedState, value: ['5', '10'] } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi: {
          ...parentApi,
          lastSavedStateForChild$: () => of(savedState),
          getLastSavedStateForChild: () => savedState,
        },
      });

    test('should have unsaved changes when only the selected range changes', async () => {
      const { api } = await buildWithSelection();
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(true);
    });

    test('should drop the selected range and its filter when reset to the last saved state', async () => {
      const { api } = await buildWithSelection();
      await waitFor(() => expect(api.appliedFilters$.value).toBeDefined());

      api.applySerializedState(savedState);

      expect(api.serializeState().value).toBeUndefined();
      await waitFor(() => expect(api.appliedFilters$.value).toBeUndefined());
      expect(await firstValueFrom(api.hasUnsavedChanges$)).toBe(false);
    });

    test('should remove the selected range and its filter when the selections are cleared', async () => {
      const { api } = await buildWithSelection();
      await waitFor(() => expect(api.appliedFilters$.value).toBeDefined());
      expect(api.hasSelections$.value).toBe(true);

      api.clearSelections();

      expect(api.serializeState().value).toBeUndefined();
      expect(api.hasSelections$.value).toBe(false);
      await waitFor(() => expect(api.appliedFilters$.value).toBeUndefined());
    });
  });

  describe('editing', () => {
    const initialState = {
      ...DEFAULT_RANGE_SLIDER_STATE,
      data_view_id: 'myDataViewId',
      field_name: 'myFieldName',
      step: 100,
      value: ['200', '1000'],
    } as RangeSliderControlState;

    /** Opens the editor of a control, and returns the callback that the editor saves with */
    const buildAndEdit = async () => {
      mockOpenDataControlEditor.mockClear();
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState,
        finalizeApi,
        uuid,
        parentApi,
      });
      await api.onEdit();
      const { initialState: editorState, onUpdate } = getEditorParams();
      return { api, editorState, onUpdate };
    };

    test('should keep the selected range when only the title changes', async () => {
      const { api, editorState, onUpdate } = await buildAndEdit();

      onUpdate({ ...editorState, title: 'Average ticket price' });

      expect(api.serializeState()).toEqual(
        expect.objectContaining({
          title: 'Average ticket price',
          field_name: 'myFieldName',
          step: 100,
          value: ['200', '1000'],
        })
      );
    });

    test('should clear the selected range when the field changes', async () => {
      const { api, editorState, onUpdate } = await buildAndEdit();

      onUpdate({ ...editorState, field_name: 'myOtherFieldName' });

      expect(api.serializeState().field_name).toBe('myOtherFieldName');
      expect(api.serializeState().value).toBeUndefined();
      await waitFor(() => expect(api.appliedFilters$.value).toBeUndefined());
    });
  });

  describe('cancelRequests', () => {
    const originalCreate = dataService.search.searchSource.create;

    afterEach(() => {
      dataService.search.searchSource.create = originalCreate;
    });

    test('api should have cancelRequests method', async () => {
      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });
      expect(api.cancelRequests).toBeDefined();
      expect(typeof api.cancelRequests).toBe('function');
    });

    test('should abort pending minMax request when cancelRequests is called', async () => {
      let capturedAbortSignal: AbortSignal | undefined;

      dataService.search.searchSource.create = jest.fn().mockImplementation(() => {
        let isAggsRequest = false;
        return {
          setField: (key: string) => {
            if (key === 'aggs') {
              isAggsRequest = true;
            }
          },
          fetch$: ({ abortSignal }: { abortSignal?: AbortSignal }) => {
            if (isAggsRequest) {
              capturedAbortSignal = abortSignal;
              return new Subject();
            }
            return of({
              rawResponse: { hits: { total: { value: totalResults } } },
            });
          },
        };
      });

      const { api } = await factory.buildEmbeddable({
        initializeDrilldownsManager: jest.fn(),
        initialState: {
          ...DEFAULT_RANGE_SLIDER_STATE,
          data_view_id: 'myDataViewId',
          field_name: 'myFieldName',
        } as RangeSliderControlState,
        finalizeApi,
        uuid,
        parentApi,
      });

      await waitFor(() => expect(capturedAbortSignal).toBeDefined());

      expect(capturedAbortSignal!.aborted).toBe(false);

      api.cancelRequests();

      expect(capturedAbortSignal!.aborted).toBe(true);
    });
  });

  describe('anyStateChange$', () => {
    let embeddableApi: RangeSliderControlApi;
    beforeEach((done) => {
      factory
        .buildEmbeddable({
          initializeDrilldownsManager: jest.fn(),
          initialState: rangeSliderControlSchema.parse({
            data_view_id: 'oldDataViewId',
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
});
