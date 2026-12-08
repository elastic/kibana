/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import deepEqual from 'react-fast-compare';
import {
  BehaviorSubject,
  combineLatest,
  debounceTime,
  filter,
  from,
  map,
  merge,
  of,
  skip,
  switchMap,
} from 'rxjs';

import type {
  OptionsListESQLControlState,
  OptionsListSearchTechnique,
  OptionsListSelection,
} from '@kbn/controls-schemas';
import type { AggregateQuery, TimeRange } from '@kbn/es-query';
import type { ESQLControlVariable, QueryESQLControl } from '@kbn/esql-types';
import { EsqlControlType, ESQLVariableType, isStaticESQLControl } from '@kbn/esql-types';
import { castESQLValue, getESQLQueryVariables, hasStartEndParams } from '@kbn/esql-utils';
import {
  apiHasSections,
  fetch$,
  type PublishingSubject,
  type StateComparators,
} from '@kbn/presentation-publishing';

import {
  getESQLSingleColumnValues,
  type OptionsListSuggestions,
} from '../../../common/options_list';
import { dataService } from '../../services/kibana_services';
import { getControlsTimezone } from '../utils';
import { initializeTemporayStateManager } from '../data_controls/options_list_control/temporay_state_manager';
import type { ESQLOptionsListRuntimeState } from './types';

function selectedOptionsComparatorFunction(a?: OptionsListSelection[], b?: OptionsListSelection[]) {
  return deepEqual(a ?? [], b ?? []);
}

/**
 * Single derivation of the control type from a state object, used both at creation and on
 * reinitialization so the two never disagree. Both type guards return false when control_type
 * is missing; treating that as a query control matches the previous creation-time behavior.
 */
const getControlType = (state?: object): EsqlControlType =>
  isStaticESQLControl(state) ? EsqlControlType.STATIC_VALUES : EsqlControlType.VALUES_FROM_QUERY;

type SelectionComparators = StateComparators<
  Pick<
    ESQLOptionsListRuntimeState,
    | 'selected_options'
    | 'variable_name'
    | 'single_select'
    | 'variable_type'
    | 'control_type'
    | 'title'
    | 'available_options'
  > &
    Partial<Pick<QueryESQLControl, 'esql_query'>>
>;

export const getSelectionComparators = (): SelectionComparators => {
  return {
    selected_options: selectedOptionsComparatorFunction,
    variable_name: 'referenceEquality',
    variable_type: 'referenceEquality',
    title: 'referenceEquality',
    single_select: 'referenceEquality',
    control_type: 'referenceEquality',
    available_options: 'deepEquality',
    // static controls never serialize esql_query, so this comparator only sees undefined there
    esql_query: 'referenceEquality',
  };
};

export function initializeESQLControlManager(
  uuid: string,
  parentApi: unknown,
  initialState: OptionsListESQLControlState,
  setDataLoading: (loading: boolean) => void
) {
  const sectionId$ = apiHasSections(parentApi) ? parentApi.panelSection$(uuid) : of(undefined);
  /** The control type can change at runtime when the control is edited, so track it as a subject */
  const controlType$ = new BehaviorSubject<EsqlControlType>(getControlType(initialState));
  const isQueryControl = () => controlType$.getValue() === EsqlControlType.VALUES_FROM_QUERY;
  const isStaticControl = controlType$.getValue() === EsqlControlType.STATIC_VALUES;

  const availableOptions$ = new BehaviorSubject<string[]>(
    isStaticControl ? (initialState.available_options ?? []) : []
  );
  const selectedOptions$ = new BehaviorSubject<string[]>(initialState.selected_options);
  const hasSelections$ = new BehaviorSubject<boolean>(false); // hardcoded to false to prevent clear action from appearing.
  const singleSelect$ = new BehaviorSubject<boolean>(initialState.single_select);
  const variableName$ = new BehaviorSubject<string>(initialState.variable_name);
  const variableType$ = new BehaviorSubject<ESQLVariableType>(
    initialState.variable_type as ESQLVariableType
  );
  const esqlQuery$ = new BehaviorSubject<string>(
    isStaticControl ? '' : initialState.esql_query
  );
  let valuesColumnType: string | undefined;
  const totalCardinality$ = new BehaviorSubject<number>(
    isStaticControl ? initialState.available_options.length : 0
  );

  const searchString$ = new BehaviorSubject<string>('');
  const displayedAvailableOptions$ = new BehaviorSubject<OptionsListSuggestions<string>>(
    isStaticControl ? initialState.available_options.map((value) => ({ value })) : []
  );

  // Use it for incompatible suggestions
  const temporaryStateManager = initializeTemporayStateManager<string>();

  function setSearchString(next: string) {
    searchString$.next(next);
  }

  function setSelectedOptions(next: OptionsListSelection[] | undefined) {
    if (!next) return;
    const selected = next as string[];
    if (!selectedOptionsComparatorFunction(selectedOptions$.value, selected)) {
      selectedOptions$.next(selected);
    }
  }

  function haveVariablesValuesChanged(
    currentVariables: ESQLControlVariable[],
    previousVariables: ESQLControlVariable[],
    variablesInQuery: string[]
  ): boolean {
    if (variablesInQuery.length === 0) return false;

    for (const variableName of variablesInQuery) {
      const currentVariable = currentVariables.find((v) => v.key === variableName);
      const previousVariable = previousVariables.find((v) => v.key === variableName);

      if (!deepEqual(currentVariable?.value, previousVariable?.value)) {
        return true;
      }
    }
    return false;
  }

  // For Values From Query controls, update values on dashboard load/reload
  // or when dependencies change in case of chaining controls
  let previousESQLVariables: ESQLControlVariable[] = [];
  let previousTimeRange: TimeRange | undefined;
  let hasInitialFetch = false;
  let fetchAbortController = new AbortController();
  // only query controls fetch; combining with controlType$ re-runs this pipeline when the type
  // changes, so switching a control from static to query in the edit flyout fetches the new query
  const fetchSubscription = combineLatest([fetch$({ uuid, parentApi }), controlType$])
    .pipe(
      filter(([, controlType]) => controlType === EsqlControlType.VALUES_FROM_QUERY),
      map(([fetchContext]) => fetchContext),
      filter(({ esqlVariables, timeRange }) => {
        if (hasStartEndParams(esqlQuery$.getValue()) && !timeRange) {
          return false;
        }
        const variablesInQuery = getESQLQueryVariables(esqlQuery$.getValue());
        const variablesInParent = esqlVariables || [];

        // Filter out this control's own variable
        const currentVariableName = variableName$.getValue();
        const externalVariables = variablesInParent.filter(
          (variable) => variable.key !== currentVariableName
        );

        // Check if timeRange has changed
        const timeRangeChanged = !deepEqual(previousTimeRange, timeRange);

        const shouldFetch =
          !hasInitialFetch ||
          timeRangeChanged ||
          haveVariablesValuesChanged(externalVariables, previousESQLVariables, variablesInQuery);

        if (shouldFetch) {
          previousESQLVariables = [...externalVariables];
          previousTimeRange = timeRange ? { ...timeRange } : undefined;
          hasInitialFetch = true;
        }

        return shouldFetch;
      }),
      switchMap(({ timeRange, esqlVariables }) => {
        fetchAbortController.abort();
        fetchAbortController = new AbortController();
        const { signal } = fetchAbortController;

        setDataLoading(true);
        const variablesInParent = esqlVariables || [];
        return from(
          getESQLSingleColumnValues({
            query: esqlQuery$.getValue(),
            search: dataService.search,
            signal,
            timeRange,
            esqlVariables: variablesInParent,
            timezone: getControlsTimezone(),
          })
        );
      })
    )
    .subscribe((result) => {
      setDataLoading(false);
      // ignore a result that resolved just before the control was switched to static
      if (!isQueryControl()) return;
      if (getESQLSingleColumnValues.isSuccess(result)) {
        valuesColumnType = result.column.type;
        const newAvailableOptions = result.values.map(
          // Coerce numeric columns into strings
          (value) => String(value)
        );
        availableOptions$.next(newAvailableOptions);

        // Check if current selections are still compatible
        const currentSelections = selectedOptions$.getValue() ?? [];
        const incompatibleSelections = new Set<string>();

        currentSelections.forEach((selection) => {
          if (!newAvailableOptions.includes(selection)) {
            incompatibleSelections.add(selection);
          }
        });

        // Update incompatible selections
        temporaryStateManager.api.setInvalidSelections(incompatibleSelections);
      }
    });

  // Filter the displayed available options by the current search string
  // TODO: Run this filtering server-side instead of client side; this just replicates the basic behavior
  // of a combo box dropdown for keyboard accessibility
  const availableOptionsSearchSubscription = combineLatest([searchString$, availableOptions$])
    .pipe(debounceTime(50))
    .subscribe(([searchString, availableOptions]) => {
      const displayOptions =
        availableOptions?.filter((option) =>
          option.toLowerCase().includes(searchString.toLowerCase())
        ) ?? [];
      displayedAvailableOptions$.next(displayOptions.map((value) => ({ value })));
      totalCardinality$.next(displayOptions.length);
    });

  // derive ESQL control variable from state.
  const getEsqlVariable = (sectionId?: string) => {
    const isSingleSelect = singleSelect$.value;
    const selectedValues = selectedOptions$.value;
    const columnType = isQueryControl() ? valuesColumnType : undefined;

    // For single select, return the first value; for multi-select, return the array
    let value: ESQLControlVariable['value'];

    if (isSingleSelect) {
      // Single select: return the first value or empty string if none selected
      const firstValue = selectedValues[0];
      if (firstValue !== undefined) {
        value = castESQLValue(firstValue, columnType);
      } else {
        value = '';
      }
    } else {
      // Multi select: return array with numbers converted from strings when possible
      value = selectedValues.map((val) => castESQLValue(val, columnType));
    }

    return {
      key: variableName$.value,
      value,
      type: variableType$.value,
      meta: {
        controlledBy: uuid,
        ...(sectionId && { group: sectionId }),
      },
    };
  };

  const startingSection = apiHasSections(parentApi) ? parentApi.getPanelSection(uuid) : undefined;
  const esqlVariable$ = new BehaviorSubject<ESQLControlVariable>(getEsqlVariable(startingSection));
  const variableSubscriptions = combineLatest([
    sectionId$,
    variableName$,
    variableType$,
    selectedOptions$,
    availableOptions$,
    singleSelect$,
  ])
    .pipe(skip(1)) // esqlVariable$ is initialized above
    .subscribe(([sectionId]) => {
      const newVariables = getEsqlVariable(sectionId);
      if (!deepEqual(esqlVariable$.getValue(), newVariables))
        esqlVariable$.next(getEsqlVariable(sectionId));
    });

  const query$ = new BehaviorSubject<AggregateQuery>({
    esql: isStaticControl ? '' : (initialState.esql_query ?? ''),
  });
  const publishQuerySubscription = esqlQuery$.subscribe((esql) => {
    query$.next({ esql });
  });

  return {
    cleanup: () => {
      fetchAbortController.abort();
      variableSubscriptions.unsubscribe();
      fetchSubscription.unsubscribe();
      availableOptionsSearchSubscription.unsubscribe();
      publishQuerySubscription.unsubscribe();
    },
    api: {
      hasSelections$: hasSelections$ as PublishingSubject<boolean | undefined>,
      esqlVariable$: esqlVariable$ as PublishingSubject<ESQLControlVariable>,
      singleSelect$: singleSelect$ as PublishingSubject<boolean>,
      query$,
      cancelRequests: () => {
        fetchAbortController.abort();
        fetchAbortController = new AbortController();
      },
    },
    anyStateChange$: merge(
      selectedOptions$.pipe(
        skip(1),
        map(() => undefined)
      ),
      availableOptions$.pipe(
        skip(1),
        map(() => undefined)
      ),
      variableName$.pipe(
        skip(1),
        map(() => undefined)
      ),
      singleSelect$.pipe(
        skip(1),
        map(() => undefined)
      ),
      variableType$.pipe(
        skip(1),
        map(() => undefined)
      ),
      esqlQuery$.pipe(
        skip(1),
        map(() => undefined)
      ),
      controlType$.pipe(
        skip(1),
        map(() => undefined)
      )
    ),
    reinitializeState: (lastSaved?: ESQLOptionsListRuntimeState) => {
      valuesColumnType = undefined;
      temporaryStateManager.api.setInvalidSelections(new Set());
      previousESQLVariables = [];
      previousTimeRange = undefined;
      hasInitialFetch = false;
      // the type can be switched in the edit flyout; derive it from the incoming state and apply
      // it after the other updates so the fetch it triggers sees the new query and variable name
      const nextControlType = lastSaved ? getControlType(lastSaved) : undefined;
      const isTypeSwitch =
        nextControlType !== undefined && controlType$.getValue() !== nextControlType;
      if (isTypeSwitch) {
        // abort any in-flight suggestions fetch before the type changes so a stale result
        // cannot overwrite the switched-in state
        fetchAbortController.abort();
        fetchAbortController = new AbortController();
      }
      setSelectedOptions(lastSaved?.selected_options ?? []);
      variableName$.next(lastSaved?.variable_name ?? '');
      singleSelect$.next(lastSaved?.single_select ?? true);
      variableType$.next((lastSaved?.variable_type as ESQLVariableType) ?? ESQLVariableType.VALUES);
      availableOptions$.next(lastSaved?.available_options ?? []);
      esqlQuery$.next(
        nextControlType === EsqlControlType.VALUES_FROM_QUERY
          ? ((lastSaved as QueryESQLControl | undefined)?.esql_query ?? '')
          : ''
      );
      if (isTypeSwitch) {
        controlType$.next(nextControlType);
      }
    },
    getLatestState: (): OptionsListESQLControlState => {
      return {
        selected_options: selectedOptions$.getValue(),
        variable_name: variableName$.getValue(),
        single_select: singleSelect$.getValue(),
        variable_type: variableType$.getValue(),
        ...(isQueryControl()
          ? { control_type: EsqlControlType.VALUES_FROM_QUERY, esql_query: esqlQuery$.getValue() }
          : {
              control_type: EsqlControlType.STATIC_VALUES,
              available_options: availableOptions$.getValue(),
            }),
      };
    },
    internalApi: {
      selectedOptions$,
      availableOptions$: displayedAvailableOptions$,
      totalCardinality$,
      setSelectedOptions,
      setSearchString,
      searchTechnique$: new BehaviorSubject<OptionsListSearchTechnique>('wildcard'),
      searchString$,
      searchStringValid$: new BehaviorSubject(true),
      invalidSelections$: temporaryStateManager.api.invalidSelections$,
      setInvalidSelections: temporaryStateManager.api.setInvalidSelections,
      variableName$,
    },
  };
}
