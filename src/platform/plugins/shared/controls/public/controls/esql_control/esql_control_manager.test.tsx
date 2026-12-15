/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { waitFor } from '@testing-library/react';
import { EsqlControlType, ESQLVariableType } from '@kbn/esql-types';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';
import { DEFAULT_ESQL_OPTIONS_LIST_STATE } from '@kbn/controls-constants';
import { getSelectionComparators, initializeESQLControlManager } from './esql_control_manager';
import type { ESQLOptionsListRuntimeState } from './types';
import { BehaviorSubject } from 'rxjs';

const MOCK_VALUES_FROM_QUERY = ['option1', 'option2', 'option3', 'option4', 'option5'];

jest.mock('../../../common/options_list/get_esql_single_column_values', () => {
  const fn = Object.assign(
    jest.fn(async () => ({
      values: MOCK_VALUES_FROM_QUERY,
      column: { type: 'keyword' },
    })),
    {
      isSuccess: () => true,
    }
  );
  return { getESQLSingleColumnValues: fn };
});

const getMock = () =>
  jest.requireMock('../../../common/options_list/get_esql_single_column_values')
    .getESQLSingleColumnValues as jest.Mock;

const mockFetch$ = new BehaviorSubject({});
jest.mock('@kbn/presentation-publishing', () => ({
  ...jest.requireActual('@kbn/presentation-publishing'),
  fetch$: () => mockFetch$,
}));

describe('initializeESQLControlManager', () => {
  const uuid = 'myESQLControl';

  const dashboardApi = {};

  describe('values from query', () => {
    test('uses the fetch context time range and fetches again on Refresh', async () => {
      const resolvedTimeRange = {
        from: '2026-11-01T11:00:00.000Z',
        to: '2026-11-01T12:00:00.000Z',
      };
      mockFetch$.next({
        timeRange: resolvedTimeRange,
        searchSessionId: 'cached-session',
      });
      getMock().mockClear();
      const manager = initializeESQLControlManager(
        uuid,
        dashboardApi,
        {
          ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
          control_type: EsqlControlType.VALUES_FROM_QUERY,
          variable_name: 'variable1',
          variable_type: ESQLVariableType.VALUES,
          esql_query: 'FROM foo | WHERE @timestamp >= ?_tstart | KEEP field',
        },
        jest.fn()
      );

      await waitFor(() => expect(getMock()).toHaveBeenCalledTimes(1));
      expect(getMock()).toHaveBeenLastCalledWith(
        expect.objectContaining({ sessionId: 'cached-session', timeRange: resolvedTimeRange })
      );
      mockFetch$.next({
        timeRange: resolvedTimeRange,
        searchSessionId: 'refreshed-session',
        isReload: true,
      });
      await waitFor(() => expect(getMock()).toHaveBeenCalledTimes(2));
      expect(getMock()).toHaveBeenLastCalledWith(
        expect.objectContaining({ sessionId: 'refreshed-session' })
      );
      manager.cleanup();
      mockFetch$.next({});
    });

    test('should load availableOptions but not serialize them', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        selected_options: ['option1'],
        available_options: ['option1', 'option2'], // Test backwards compatibility with serialized availableOptions
        variable_name: 'variable1',
        variable_type: 'values',
        esql_query: 'FROM foo | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
      } as OptionsListESQLControlState;

      let dataHasLoaded = false;
      const selections = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      selections.internalApi.availableOptions$.subscribe((result) => {
        if (result?.length === 5) dataHasLoaded = true;
      });

      await waitFor(() => {
        expect(dataHasLoaded).toBe(true);
      });

      const latestState = selections.getLatestState();
      expect('availableOptions' in latestState).toBeFalsy();
      expect(latestState).toMatchInlineSnapshot(`
        Object {
          "control_type": "VALUES_FROM_QUERY",
          "esql_query": "FROM foo | STATS BY column",
          "selected_options": Array [
            "option1",
          ],
          "single_select": true,
          "variable_name": "variable1",
          "variable_type": "values",
        }
      `);
    });
  });

  describe('static values', () => {
    test('should not load availableOptions and instead just serialize them', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        selected_options: ['option1'],
        available_options: ['option1', 'option2'],
        variable_name: 'variable1',
        variable_type: 'values',
        control_type: EsqlControlType.STATIC_VALUES,
      } as OptionsListESQLControlState;

      const selections = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      await waitFor(() => {
        const availableOptions = selections.internalApi.availableOptions$.getValue();
        expect(availableOptions?.length).toBe(2);
      });

      const latestState = selections.getLatestState();
      expect(latestState).toMatchInlineSnapshot(`
        Object {
          "available_options": Array [
            "option1",
            "option2",
          ],
          "control_type": "STATIC_VALUES",
          "selected_options": Array [
            "option1",
          ],
          "single_select": true,
          "variable_name": "variable1",
          "variable_type": "values",
        }
      `);
    });
  });

  describe('esqlVariable$', () => {
    test('should emit single value for single-select mode', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        selected_options: ['option1'],
        available_options: ['option1', 'option2'],
        variable_name: 'myVariable',
        variable_type: 'values',
        control_type: EsqlControlType.STATIC_VALUES,
        title: 'Test Control',
        esql_query: '',
      } as OptionsListESQLControlState;

      const selections = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());
      await waitFor(() => {
        const variable = selections.api.esqlVariable$.getValue();
        expect(variable).toEqual({
          key: 'myVariable',
          value: 'option1',
          type: 'values',
          meta: {
            controlledBy: 'myESQLControl',
          },
        });
      });
    });

    test('should emit array for multi-select mode', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        selected_options: ['option1', 'option2'],
        available_options: ['option1', 'option2', 'option3'],
        variable_name: 'myVariable',
        variable_type: 'values',
        control_type: EsqlControlType.STATIC_VALUES,
        single_select: false,
        title: 'Test Control',
        esql_query: '',
      } as OptionsListESQLControlState;

      const selections = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());
      await waitFor(() => {
        const variable = selections.api.esqlVariable$.getValue();
        expect(variable).toEqual({
          key: 'myVariable',
          value: ['option1', 'option2'],
          type: 'values',
          meta: {
            controlledBy: 'myESQLControl',
          },
        });
      });
    });
  });

  describe('allow_any', () => {
    const getState = (overrides: Partial<OptionsListESQLControlState>) =>
      ({
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        available_options: ['option1', 'option2'],
        variable_name: 'myVariable',
        variable_type: 'values',
        control_type: EsqlControlType.STATIC_VALUES,
        ...overrides,
      }) as OptionsListESQLControlState & ESQLOptionsListRuntimeState;

    test('should emit the "Any" value when nothing is selected', () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ allow_any: true, selected_options: [] }),
        jest.fn()
      );
      expect(selections.api.esqlVariable$.getValue()).toMatchObject({
        value: '__ANY__',
        meta: { allowsAny: true },
      });
      expect(selections.api.hasSelections$.getValue()).toBe(false);
      expect(selections.getLatestState().allow_any).toBe(true);
    });

    test('should emit the "Any" value for an empty multi-select', () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ allow_any: true, single_select: false, selected_options: [] }),
        jest.fn()
      );
      expect(selections.api.esqlVariable$.getValue().value).toBe('__ANY__');
    });

    test('should go back to "Any" when the selections are cleared', async () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ allow_any: true, selected_options: ['option1'] }),
        jest.fn()
      );
      expect(selections.api.esqlVariable$.getValue().value).toBe('option1');
      expect(selections.api.hasSelections$.getValue()).toBe(true);

      selections.api.clearSelections();

      expect(selections.api.esqlVariable$.getValue().value).toBe('__ANY__');
      expect(selections.api.hasSelections$.getValue()).toBe(false);
    });

    test('should not be clearable and should not send "Any" when it is not allowed', () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ selected_options: [] }),
        jest.fn()
      );
      expect(selections.api.esqlVariable$.getValue().value).toBe('');
      expect(selections.api.hasSelections$.getValue()).toBe(false);
      expect('allow_any' in selections.getLatestState()).toBe(false);

      selections.internalApi.setSelectedOptions(['option1']);
      expect(selections.api.hasSelections$.getValue()).toBe(false);
    });

    test('should apply the setting of an edited control', () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ selected_options: [] }),
        jest.fn()
      );
      expect(selections.api.esqlVariable$.getValue().value).toBe('');

      selections.reinitializeState(getState({ allow_any: true, selected_options: [] }));

      expect(selections.api.allowAny$.getValue()).toBe(true);
      expect(selections.api.esqlVariable$.getValue()).toMatchObject({
        value: '__ANY__',
        meta: { allowsAny: true },
      });

      selections.reinitializeState(getState({ selected_options: [] }));

      expect(selections.api.allowAny$.getValue()).toBe(false);
      expect(selections.api.esqlVariable$.getValue().value).toBe('');
    });

    test('should drop the invalid selections when the selections are cleared', () => {
      const selections = initializeESQLControlManager(
        uuid,
        dashboardApi,
        getState({ allow_any: true, selected_options: ['gone'] }),
        jest.fn()
      );
      selections.internalApi.setInvalidSelections(new Set(['gone']));

      selections.api.clearSelections();

      expect(selections.internalApi.invalidSelections$.getValue()).toEqual(new Set());
      expect(selections.internalApi.selectedOptions$.getValue()).toEqual([]);
    });

    test('should compare a missing setting as off', () => {
      const { allow_any: isEqual } = getSelectionComparators(EsqlControlType.STATIC_VALUES);
      if (typeof isEqual !== 'function') {
        throw new Error('expected a comparator function');
      }
      expect(isEqual(undefined, false)).toBe(true);
      expect(isEqual(true, undefined)).toBe(false);
      expect(isEqual(true, true)).toBe(true);
    });
  });

  describe('chaining variables controls', () => {
    test('should refetch values when the query variables change', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable2',
        variable_type: ESQLVariableType.VALUES,
        // query depends on another variable
        esql_query: 'FROM foo | WHERE column1 == ?variable1 | STATS BY column2',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
        title: 'My variable',
      } as OptionsListESQLControlState;

      const setDataLoadingMock = jest.fn();
      initializeESQLControlManager(uuid, dashboardApi, initialState, setDataLoadingMock);

      setDataLoadingMock.mockClear();
      // Initial variables
      mockFetch$.next({
        esqlVariables: [
          {
            key: 'variable1',
            value: 'newValue1',
            type: ESQLVariableType.VALUES,
          },
        ],
      });

      await waitFor(() => {
        expect(setDataLoadingMock).toHaveBeenCalledWith(false);
      });

      // Change the variable
      setDataLoadingMock.mockClear();
      mockFetch$.next({
        esqlVariables: [
          {
            key: 'variable1',
            value: 'newValue2',
            type: ESQLVariableType.VALUES,
          },
        ],
      });

      await waitFor(() => {
        expect(setDataLoadingMock).toHaveBeenCalledWith(true);
      });
    });

    test("should not refetch when the variable value doesn't change", async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable1',
        variable_type: ESQLVariableType.VALUES,
        esql_query: 'FROM foo | WHERE column1 == ?variable2 | STATS BY column2',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
        title: 'My variable',
      } as OptionsListESQLControlState;

      const setDataLoadingMock = jest.fn();
      initializeESQLControlManager(uuid, dashboardApi, initialState, setDataLoadingMock);

      // Initial variables
      mockFetch$.next({
        esqlVariables: [
          {
            key: 'variable1',
            value: 'newValue1',
            type: ESQLVariableType.VALUES,
          },
        ],
      });

      await waitFor(() => {
        expect(setDataLoadingMock).toHaveBeenCalledWith(false);
      });

      setDataLoadingMock.mockClear();
      mockFetch$.next({
        esqlVariables: [
          {
            key: 'variable1',
            value: 'newValue1',
            type: ESQLVariableType.VALUES,
          },
        ],
      });

      expect(setDataLoadingMock).not.toHaveBeenCalled();
    });

    test('should refetch values when the timeRange changes', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable1',
        variable_type: ESQLVariableType.VALUES,
        esql_query:
          'FROM foo | WHERE @timestamp >= ?start AND @timestamp <= ?end | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
        title: 'My variable',
      } as OptionsListESQLControlState;

      const setDataLoadingMock = jest.fn();
      initializeESQLControlManager(uuid, dashboardApi, initialState, setDataLoadingMock);

      setDataLoadingMock.mockClear();
      // Initial fetch with timeRange
      mockFetch$.next({
        timeRange: { from: '2024-01-01', to: '2024-01-31' },
        esqlVariables: [],
      });

      await waitFor(() => {
        expect(setDataLoadingMock).toHaveBeenCalledWith(false);
      });

      // Change the timeRange (query and variables stay the same)
      setDataLoadingMock.mockClear();
      mockFetch$.next({
        timeRange: { from: '2024-02-01', to: '2024-02-28' },
        esqlVariables: [],
      });

      await waitFor(() => {
        expect(setDataLoadingMock).toHaveBeenCalledWith(true);
      });
    });
  });

  describe('abort signal', () => {
    test('should pass an AbortSignal to getESQLSingleColumnValues', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable1',
        variable_type: ESQLVariableType.VALUES,
        esql_query: 'FROM foo | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
      } as OptionsListESQLControlState;

      const mock = getMock();
      mock.mockClear();
      initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      await waitFor(() => {
        expect(mock).toHaveBeenCalled();
      });

      const callArgs = mock.mock.calls[0][0];
      expect(callArgs.signal).toBeInstanceOf(AbortSignal);
      expect(callArgs.signal.aborted).toBe(false);
    });

    test('should abort the signal on cleanup', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable1',
        variable_type: ESQLVariableType.VALUES,
        esql_query: 'FROM foo | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
      } as OptionsListESQLControlState;

      const mock = getMock();
      mock.mockClear();
      const manager = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      await waitFor(() => {
        expect(mock).toHaveBeenCalled();
      });

      const callArgs = mock.mock.calls[0][0];
      expect(callArgs.signal.aborted).toBe(false);

      manager.cleanup();

      expect(callArgs.signal.aborted).toBe(true);
    });

    test('cancelRequests() should abort in-flight request', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable1',
        variable_type: ESQLVariableType.VALUES,
        esql_query: 'FROM foo | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
      } as OptionsListESQLControlState;

      const mock = getMock();
      mock.mockClear();
      const manager = initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      await waitFor(() => {
        expect(mock).toHaveBeenCalled();
      });

      const callArgs = mock.mock.calls[0][0];
      expect(callArgs.signal.aborted).toBe(false);

      manager.api.cancelRequests();

      expect(callArgs.signal.aborted).toBe(true);
    });

    test('should abort previous request when new fetch starts', async () => {
      const initialState = {
        ...DEFAULT_ESQL_OPTIONS_LIST_STATE,
        variable_name: 'variable2',
        variable_type: ESQLVariableType.VALUES,
        esql_query: 'FROM foo | WHERE col == ?variable1 | STATS BY column',
        control_type: EsqlControlType.VALUES_FROM_QUERY,
      } as OptionsListESQLControlState;

      const mock = getMock();
      mock.mockClear();
      initializeESQLControlManager(uuid, dashboardApi, initialState, jest.fn());

      // Wait for initial fetch (triggered on subscription); mock was cleared before init
      // so mock.mock.calls[0] belongs to this manager's initial fetch
      await waitFor(() => expect(mock).toHaveBeenCalled());

      const firstSignal: AbortSignal = mock.mock.calls[0][0].signal;
      expect(firstSignal.aborted).toBe(false);

      // Trigger second fetch by changing the variable value; switchMap aborts the
      // previous AbortController synchronously before starting the new request
      mockFetch$.next({
        esqlVariables: [
          { key: 'variable1', value: 'newAbortTestValue', type: ESQLVariableType.VALUES },
        ],
      });

      await waitFor(() => expect(firstSignal.aborted).toBe(true));
    });
  });
});
