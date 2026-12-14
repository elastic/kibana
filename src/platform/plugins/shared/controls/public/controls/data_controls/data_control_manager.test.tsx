/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import { BehaviorSubject, filter, first, firstValueFrom, skip } from 'rxjs';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { ESQLVariableType } from '@kbn/esql-types';
import { dataViewsService, fieldFormatsService } from '../../services/kibana_services';
import { initializeDataControlManager } from './data_control_manager';
import { initializeStateManager } from '@kbn/presentation-publishing';
import { ControlValuesSource, DEFAULT_DATA_CONTROL_STATE } from '@kbn/controls-constants';
import type { DataControlState } from '@kbn/controls-schemas';
import { EsqlSource } from '@kbn/data-source';
import type { FilterableSource } from '@kbn/data-source';

const mockGetESQLSingleColumnValues = jest.fn();
jest.mock('../../../common/options_list/get_esql_single_column_values', () => {
  const fn = (...args: unknown[]) => mockGetESQLSingleColumnValues(...args);
  fn.isSuccess = (result: unknown) => !!result && 'column' in (result as Record<string, unknown>);
  fn.isMultiColumnError = (result: unknown) =>
    !!result && 'columns' in (result as Record<string, unknown>);
  fn.hasNoResults = (result: unknown) =>
    fn.isSuccess(result) && !(result as { values?: unknown[] }).values?.length;
  fn.isNumericResult = () => false;
  return { getESQLSingleColumnValues: fn };
});

interface EditorParams {
  initialState: Partial<DataControlState>;
  onUpdate: (state: Partial<DataControlState>) => void;
}
const mockOpenDataControlEditor = jest.fn<void, [EditorParams]>();
jest.mock('./open_data_control_editor', () => ({
  openDataControlEditor: (params: EditorParams) => mockOpenDataControlEditor(params),
}));
const getEditorParams = (): EditorParams => {
  const params = mockOpenDataControlEditor.mock.lastCall?.[0];
  if (!params) throw new Error('The editor was not opened');
  return params;
};

const mockResolveControlSource = jest.fn();
jest.mock('../utils/control_source', () => {
  const actual = jest.requireActual('../utils/control_source');
  return {
    ...actual,
    resolveControlSource: (...args: unknown[]) =>
      (mockResolveControlSource.getMockImplementation() ?? actual.resolveControlSource)(...args),
  };
});

describe('initializeDataControlManager', () => {
  const esqlFilterableSource: FilterableSource = {
    kind: 'esql',
    id: 'esqlDatasetId',
    title: 'logs-*',
    fields: [],
    getFieldByName: (name: string) => ({ name, type: 'string' }),
    isTimeBased: () => false,
  };
  const mockForDataset = jest.spyOn(EsqlSource, 'forDataset').mockResolvedValue({
    kind: 'esql',
    toFilterableSource: async () => esqlFilterableSource,
  } as unknown as EsqlSource);

  afterEach(() => {
    mockResolveControlSource.mockReset();
  });

  const dataControlState: DataControlState = {
    ...DEFAULT_DATA_CONTROL_STATE,
    data_view_id: 'myDataViewId',
    field_name: 'myFieldName',
    values_source: ControlValuesSource.FIELD,
    esql_query: undefined as never,
    title: undefined,
  };

  dataViewsService.get = async (id: string): Promise<DataView> => {
    if (id !== 'myDataViewId' && id !== 'noFormatterSourceId') {
      throw new Error(`Simulated error: no data view found for id ${id}`);
    }
    return {
      id,
      getFieldByName: (fieldName: string) => {
        return [
          {
            displayName: 'My field name',
            name: 'myFieldName',
            type: 'string',
            toSpec: () => ({ name: 'myFieldName', type: 'string' }),
          },
        ].find((field) => fieldName === field.name);
      },
      ...(id === 'myDataViewId'
        ? {
            getFormatterForField: () => ({
              convertToText: (value: unknown) => `formatted ${value}`,
            }),
          }
        : {}),
    } as unknown as DataView;
  };

  describe('data_view_id subscription', () => {
    describe('no blocking errors', () => {
      let dataControlManager: undefined | Awaited<ReturnType<typeof initializeDataControlManager>>;
      beforeAll((done) => {
        initializeDataControlManager({
          controlId: 'myControlId',
          controlType: 'myControlType',
          state: dataControlState,
          editorStateManager: initializeStateManager({}, {}),
          parentApi: {},
          typeDisplayName: 'My Control Type',
        }).then((controlManager) => {
          dataControlManager = controlManager;
          dataControlManager.api.defaultTitle$!.pipe(skip(1), first()).subscribe(() => {
            done();
          });
        });
      });

      test('should set data view', () => {
        const dataViews = dataControlManager!.api.dataSources$.value;
        expect(dataViews).not.toBeUndefined();
        expect(dataViews!.length).toBe(1);
        expect(dataViews![0].id).toBe('myDataViewId');
      });

      test('should format the values of the field with the formatter of the data view', () => {
        expect(dataControlManager!.api.fieldFormatter.value(5)).toBe('formatted 5');
      });

      test('should set default panel title', () => {
        const defaultPanelTitle = dataControlManager!.api.defaultTitle$!.value;
        expect(defaultPanelTitle).not.toBeUndefined();
        expect(defaultPanelTitle).toBe('My field name');
      });
    });

    describe('source without a formatter for its fields', () => {
      let dataControlManager: undefined | Awaited<ReturnType<typeof initializeDataControlManager>>;
      beforeAll((done) => {
        initializeDataControlManager({
          controlId: 'myControlId',
          controlType: 'myControlType',
          state: dataControlState,
          editorStateManager: initializeStateManager({}, {}),
          parentApi: {},
          typeDisplayName: 'My Control Type',
        }).then((controlManager) => {
          dataControlManager = controlManager;
          dataControlManager.api.defaultTitle$!.pipe(skip(1), first()).subscribe(() => {
            done();
          });
        });
      });

      test('should format by field type when the control changes to such a source', (done) => {
        fieldFormatsService.getDefaultInstance = jest.fn().mockReturnValue({
          convertToText: (value: unknown) => `default ${value}`,
        });
        expect(dataControlManager!.api.fieldFormatter.value(5)).toBe('formatted 5');
        dataControlManager!.api.fieldFormatter.pipe(skip(1), first()).subscribe(() => {
          expect(dataControlManager!.api.fieldFormatter.value(5)).toBe('default 5');
          expect(fieldFormatsService.getDefaultInstance).toHaveBeenCalledWith('string', undefined);
          done();
        });
        dataControlManager!.api.setDataViewId('noFormatterSourceId');
      });
    });

    describe('data view does not exist', () => {
      let dataControlManager: undefined | Awaited<ReturnType<typeof initializeDataControlManager>>;
      beforeAll((done) => {
        initializeDataControlManager({
          controlId: 'myControlId',
          controlType: 'myControlType',
          state: {
            ...dataControlState,
            data_view_id: 'notGonnaFindMeDataViewId',
          },
          editorStateManager: initializeStateManager({}, {}),
          parentApi: {},
          typeDisplayName: 'My Control Type',
        }).then((controlManager) => {
          dataControlManager = controlManager;
          dataControlManager.api.defaultTitle$!.pipe(first()).subscribe(() => {
            done();
          });
        });
      });

      test('should set blocking error', () => {
        const error = dataControlManager!.api.blockingError$.value;
        expect(error).not.toBeUndefined();
        expect(error!.message).toBe(
          'Simulated error: no data view found for id notGonnaFindMeDataViewId'
        );
      });

      test('should clear blocking error when valid data view id provided', (done) => {
        dataControlManager!.api.dataSources$.pipe(skip(1), first()).subscribe((dataView) => {
          expect(dataView).not.toBeUndefined();
          expect(dataControlManager!.api.blockingError$.value).toBeUndefined();
          done();
        });
        dataControlManager!.api.setDataViewId('myDataViewId');
      });
    });

    describe('field does not exist', () => {
      let dataControlManager: undefined | Awaited<ReturnType<typeof initializeDataControlManager>>;
      beforeAll((done) => {
        initializeDataControlManager({
          controlId: 'myControlId',
          controlType: 'myControlType',
          state: {
            ...dataControlState,
            field_name: 'notGonnaFindMeFieldName',
          },
          editorStateManager: initializeStateManager({}, {}),
          parentApi: {},
          typeDisplayName: 'My Control Type',
        }).then((controlManager) => {
          dataControlManager = controlManager;
          dataControlManager.api.defaultTitle$!.pipe(first()).subscribe(() => {
            done();
          });
        });
      });

      test('should set blocking error', () => {
        const error = dataControlManager!.api.blockingError$.value;
        expect(error).not.toBeUndefined();
        expect(error!.message).toBe('Could not locate field: notGonnaFindMeFieldName');
      });

      test('should clear blocking error when valid field name provided', (done) => {
        dataControlManager!.api.defaultTitle$!.pipe(skip(1), first()).subscribe((defaultTitle) => {
          expect(defaultTitle).toBe('My field name');
          expect(dataControlManager!.api.blockingError$.value).toBeUndefined();
          done();
        });
        dataControlManager!.api.setFieldName('myFieldName');
      });
    });

    it('does not look up the next field in the previous data view while the next one loads', async () => {
      const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
      const sourceWithField = (id: string, fieldName: string) => {
        const field = { name: fieldName, type: 'string' };
        const source: FilterableSource = {
          id,
          title: id,
          fields: [field],
          getFieldByName: (name: string) => (name === fieldName ? field : undefined),
          isTimeBased: () => false,
        };
        return { toFilterableSource: async () => source };
      };
      let loadNextSource: (source: ReturnType<typeof sourceWithField>) => void = () => {};
      mockResolveControlSource.mockImplementation(
        async ({ data_view_id: dataViewId }: DataControlState) =>
          dataViewId === 'nextDataViewId'
            ? new Promise((resolve) => {
                loadNextSource = resolve;
              })
            : sourceWithField(dataViewId ?? '', 'myFieldName')
      );
      const dataControlManager = await initializeDataControlManager({
        controlId: 'myControlId',
        controlType: 'myControlType',
        state: dataControlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'My Control Type',
      });
      await flush();
      expect(dataControlManager.api.field$.value?.name).toBe('myFieldName');

      const errors: Error[] = [];
      const errorSubscription = dataControlManager.api.blockingError$
        .pipe(filter((error): error is Error => error !== undefined))
        .subscribe((error) => errors.push(error));
      dataControlManager.reinitializeState({
        ...dataControlState,
        data_view_id: 'nextDataViewId',
        field_name: 'nextFieldName',
      });
      await flush();

      expect(errors).toEqual([]);
      expect(dataControlManager.api.field$.value?.name).toBe('myFieldName');

      loadNextSource(sourceWithField('nextDataViewId', 'nextFieldName'));
      await flush();
      errorSubscription.unsubscribe();

      expect(errors).toEqual([]);
      expect(dataControlManager.api.dataSources$.value?.[0].id).toBe('nextDataViewId');
      expect(dataControlManager.api.field$.value?.name).toBe('nextFieldName');
    });
  });

  describe('ESQL query subscription', () => {
    const esqlState: DataControlState = {
      ...dataControlState,
      values_source: ControlValuesSource.ESQL,
      esql_query: 'FROM logs | WHERE country == ?geo_dest | KEEP myFieldName',
    };

    const variable: ESQLControlVariable = {
      key: 'geo_dest',
      value: 'US',
      type: ESQLVariableType.VALUES,
    };

    beforeEach(() => {
      mockGetESQLSingleColumnValues.mockReset();
    });

    it("forwards the parent's ESQL variables to getESQLSingleColumnValues", async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[]>([variable]);

      await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { esqlVariables$ },
        typeDisplayName: 'ES|QL Control',
      });

      // Allow the subscription's async work to flush.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetESQLSingleColumnValues).toHaveBeenCalledWith(
        expect.objectContaining({ esqlVariables: [variable] })
      );
    });

    it('re-derives the column when a new variable key appears in the parent', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[]>([]);

      await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { esqlVariables$ },
        typeDisplayName: 'ES|QL Control',
      });

      await new Promise((resolve) => setTimeout(resolve, 0));
      const initialCalls = mockGetESQLSingleColumnValues.mock.calls.length;

      // Adding a new variable key must trigger a re-derivation since the query
      // referenced an unresolved parameter on the first run.
      esqlVariables$.next([variable]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetESQLSingleColumnValues.mock.calls.length).toBeGreaterThan(initialCalls);
      expect(mockGetESQLSingleColumnValues).toHaveBeenLastCalledWith(
        expect.objectContaining({ esqlVariables: [variable] })
      );
    });

    it('keeps the field while the column is re-derived for a new variable key', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[]>([]);
      const dataControlManager = await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { esqlVariables$ },
        typeDisplayName: 'ES|QL Control',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const fieldNames: Array<string | undefined> = [];
      const subscription = dataControlManager.api.fieldName$.subscribe((fieldName) =>
        fieldNames.push(fieldName)
      );
      esqlVariables$.next([variable]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      subscription.unsubscribe();

      expect(fieldNames).not.toContain(undefined);
      expect(dataControlManager.api.fieldName$.value).toBe('myFieldName');
    });

    it('skips re-derivation when only variable values change (same key set)', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[]>([variable]);

      await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { esqlVariables$ },
        typeDisplayName: 'ES|QL Control',
      });

      await new Promise((resolve) => setTimeout(resolve, 0));
      const initialCalls = mockGetESQLSingleColumnValues.mock.calls.length;

      // Same key, different value — should be a no-op for column derivation.
      esqlVariables$.next([{ ...variable, value: 'CA' }]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetESQLSingleColumnValues.mock.calls.length).toBe(initialCalls);
    });

    it('derives the column with a query that reads no data', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: [],
        column: { name: 'myFieldName', type: 'keyword' },
      });

      await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'ES|QL Control',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetESQLSingleColumnValues).toHaveBeenCalledWith(
        expect.objectContaining({ query: `${esqlState.esql_query}\n| LIMIT 0` })
      );
    });

    it('cancels the column query that a new variable key supersedes', async () => {
      mockGetESQLSingleColumnValues.mockReturnValueOnce(new Promise(() => {}));
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: [],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const esqlVariables$ = new BehaviorSubject<ESQLControlVariable[]>([]);

      const dataControlManager = await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: esqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { esqlVariables$ },
        typeDisplayName: 'ES|QL Control',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const [[{ signal: supersededSignal }]] = mockGetESQLSingleColumnValues.mock.calls;
      expect(supersededSignal.aborted).toBe(false);

      esqlVariables$.next([variable]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(supersededSignal.aborted).toBe(true);
      expect(mockGetESQLSingleColumnValues).toHaveBeenCalledTimes(2);
      // the query that completed has nothing left to cancel
      const [{ signal: completedSignal }] = mockGetESQLSingleColumnValues.mock.calls[1];
      expect(completedSignal.aborted).toBe(false);
      expect(dataControlManager.api.fieldName$.value).toBe('myFieldName');
    });

    it('derives the field from the column of the query, without storing it in the state', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const {
        data_view_id: _dataViewId,
        field_name: _fieldName,
        ...serializedEsqlState
      } = esqlState;

      const dataControlManager = await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: serializedEsqlState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'ES|QL Control',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      dataControlManager.reinitializeState(dataControlManager.getLatestState());
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(dataControlManager.api.fieldName$.value).toBe('myFieldName');
      expect(dataControlManager.api.field$.value?.name).toBe('myFieldName');
      expect(dataControlManager.api.dataSources$.value?.[0].id).toBe('esqlDatasetId');
      expect(dataControlManager.api.dataViewId$.value).toBe('');
    });

    it('does not wait forever for the initial filter when the column query fails after the source resolved', async () => {
      // the data source resolves in microtasks, so it is ready before this query fails
      mockGetESQLSingleColumnValues.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ errors: [new Error('Unknown column')] }), 0)
          )
      );
      const { data_view_id: _dataViewId, field_name: _fieldName, ...savedState } = esqlState;
      const getInitialFilter = jest.fn();

      const dataControlManager = await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: savedState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'ES|QL Control',
        willHaveInitialFilter: true,
        getInitialFilter,
      });

      expect(dataControlManager.api.blockingError$.value?.message).toBe('Unknown column');
      expect(getInitialFilter).not.toHaveBeenCalled();
    });

    it('keeps the error of a query whose column cannot be derived, without looking up the previous column', async () => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const { data_view_id: _dataViewId, field_name: _fieldName, ...savedState } = esqlState;
      const dataControlManager = await initializeDataControlManager({
        controlId: 'esqlControl',
        controlType: 'esql',
        state: savedState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'ES|QL Control',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(dataControlManager.api.blockingError$.value).toBeUndefined();

      mockGetESQLSingleColumnValues.mockResolvedValue({ errors: [new Error('Unknown column')] });
      dataControlManager.api.setEsqlQuery('FROM logs | KEEP missingField');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(dataControlManager.api.fieldName$.value).toBeUndefined();
      expect(dataControlManager.api.blockingError$.value?.message).toBe('Unknown column');
    });
  });

  describe('valuesSourceChange$', () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const fieldControlState = dataControlState;
    const queryControlState: DataControlState = {
      ...dataControlState,
      values_source: ControlValuesSource.ESQL,
      esql_query: 'FROM logs | KEEP myFieldName',
    };

    const initializeControl = async (state: DataControlState) => {
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: ['US'],
        column: { name: 'myFieldName', type: 'keyword' },
      });
      const dataControlManager = await initializeDataControlManager({
        controlId: 'myControlId',
        controlType: 'myControlType',
        state,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'My Control Type',
      });
      await flush();
      const fieldNamesAtChange: Array<string | undefined> = [];
      const subscription = dataControlManager.internalApi.valuesSourceChange$.subscribe(() =>
        fieldNamesAtChange.push(dataControlManager.api.fieldName$.value)
      );
      return { dataControlManager, fieldNamesAtChange, subscription };
    };

    /** Saves the editor of the control with `edit` applied to the state it was opened with. */
    const saveEditor = async (state: DataControlState, edit: Partial<DataControlState>) => {
      const { dataControlManager, fieldNamesAtChange, subscription } =
        await initializeControl(state);
      await dataControlManager.api.onEdit();
      const { initialState, onUpdate } = getEditorParams();
      onUpdate({ ...initialState, ...edit });
      subscription.unsubscribe();
      return fieldNamesAtChange;
    };

    it.each([
      ['another field', fieldControlState, { field_name: 'otherField' }],
      ['another data view', fieldControlState, { data_view_id: 'otherDataViewId' }],
      [
        'a query in place of a field',
        fieldControlState,
        { values_source: ControlValuesSource.ESQL, esql_query: 'FROM logs | KEEP myFieldName' },
      ],
      [
        'a query that returns another column',
        queryControlState,
        { esql_query: 'FROM logs | KEEP otherField', field_name: 'otherField' },
      ],
      [
        'a query on another FROM target',
        queryControlState,
        { esql_query: 'FROM other-* | KEEP myFieldName' },
      ],
      [
        'a query with another project routing',
        queryControlState,
        { esql_query: 'SET project_routing = "_alias:other"; FROM logs | KEEP myFieldName' },
      ],
    ])(
      'emits once, before the state is applied, when the editor saves %s',
      async (_, state, edit) => {
        expect(await saveEditor(state, edit)).toEqual(['myFieldName']);
      }
    );

    it.each([
      ['only another title', fieldControlState, { title: 'Another title' }],
      [
        'only another text of the same query',
        queryControlState,
        { esql_query: '// the same values\nFROM logs | KEEP myFieldName | SORT myFieldName' },
      ],
    ])('does not emit when the editor saves %s', async (_, state, edit) => {
      expect(await saveEditor(state, edit)).toEqual([]);
    });

    it('does not emit when a saved state with another source is restored', async () => {
      const { dataControlManager, fieldNamesAtChange, subscription } =
        await initializeControl(fieldControlState);

      dataControlManager.reinitializeState({
        ...fieldControlState,
        data_view_id: 'otherDataViewId',
        field_name: 'otherField',
      });
      await flush();
      subscription.unsubscribe();

      expect(fieldNamesAtChange).toEqual([]);
    });
  });

  describe('valuesSourceFetchPlan$', () => {
    const initializeManager = (state: Partial<DataControlState>) =>
      initializeDataControlManager({
        controlId: 'myControlId',
        controlType: 'myControlType',
        state: { ...dataControlState, ...state },
        editorStateManager: initializeStateManager({}, {}),
        parentApi: {},
        typeDisplayName: 'My Control Type',
      });
    const planOf = (manager: Awaited<ReturnType<typeof initializeManager>>) =>
      firstValueFrom(manager.api.valuesSourceFetchPlan$.pipe(filter(Boolean)));

    it('is a DSL request for a field of a data view', async () => {
      expect(await planOf(await initializeManager({}))).toEqual({ fetchMode: 'dsl' });
    });

    it('is a generated ES|QL query on the FROM target for a field of an ES|QL source', async () => {
      const esqlSource = {
        kind: 'esql',
        id: 'esqlDatasetId',
        title: 'logs-*,logs=archive',
        fields: [],
        getFieldByName: (name: string) => ({ name, type: 'string' }),
        isTimeBased: () => false,
      };
      mockResolveControlSource.mockResolvedValue({
        ...esqlSource,
        toFilterableSource: async () => esqlSource,
      });
      const manager = await initializeManager({ data_view_id: 'esqlDatasetId' });

      expect(await planOf(manager)).toEqual({
        fetchMode: 'esql',
        query: 'FROM logs-*, "logs=archive"\n| STATS BY myFieldName',
      });
    });

    it('is the query of the user, never a generated one, when the values come from a query', async () => {
      // A saved control has the query and no data view or field: they are derived from the query
      mockGetESQLSingleColumnValues.mockResolvedValue({
        values: [],
        column: { name: 'myFieldName', type: 'keyword' },
        indexPattern: 'logs-*',
      });
      const {
        data_view_id: _dataViewId,
        field_name: _fieldName,
        ...serializedState
      } = {
        ...dataControlState,
        values_source: ControlValuesSource.ESQL,
        esql_query: 'FROM logs-* | STATS BY myFieldName',
      };

      const manager = await initializeDataControlManager({
        controlId: 'myControlId',
        controlType: 'myControlType',
        state: serializedState,
        editorStateManager: initializeStateManager({}, {}),
        parentApi: { projectRouting$: new BehaviorSubject<string | undefined>('_alias:*') },
        typeDisplayName: 'My Control Type',
      });

      expect(await planOf(manager)).toEqual({
        fetchMode: 'esql',
        query: 'FROM logs-* | STATS BY myFieldName',
      });
      expect(manager.api.dataSources$.value).toEqual([esqlFilterableSource]);
      expect(manager.api.blockingError$.value).toBeUndefined();
      expect(mockForDataset).toHaveBeenCalledWith(
        expect.objectContaining({
          query: 'FROM logs-* | STATS BY myFieldName',
          projectRouting: '_alias:*',
        })
      );
    });

    it('is not known while the data source cannot be loaded', async () => {
      const manager = await initializeManager({ data_view_id: 'notGonnaFindMeDataViewId' });
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(manager.api.valuesSourceFetchPlan$.value).toBeUndefined();
    });
  });
});
