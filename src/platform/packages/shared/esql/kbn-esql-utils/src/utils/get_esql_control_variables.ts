/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQL_ANY_VALUE, EsqlControlType } from '@kbn/esql-types';
import type { ESQLControlVariable, ESQLVariableType } from '@kbn/esql-types';
import { castESQLValue } from './cast_esql_value';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const castOption = (option: string | number, columnType?: string): string | number =>
  typeof option === 'string' ? castESQLValue(option, columnType) : option;

/**
 * What an ES|QL control publishes for its selection: the "Any" value when it allows it and nothing is selected,
 * else the first option of a single-select control or every option of a multi-select one.
 * @param toValue Converts a selected option into the value sent to Elasticsearch.
 */
export const getESQLControlSelection = <Option extends string | number>(
  {
    selectedOptions,
    singleSelect,
    allowAny,
  }: { selectedOptions: readonly Option[]; singleSelect: boolean; allowAny: boolean },
  toValue: (option: Option) => string | number = (option) => option
): Pick<ESQLControlVariable, 'value' | 'meta'> => {
  const meta = allowAny ? { meta: { allowsAny: true } } : {};
  if (allowAny && selectedOptions.length === 0) {
    return { value: ESQL_ANY_VALUE, ...meta };
  }
  if (singleSelect) {
    return { value: selectedOptions.length > 0 ? toValue(selectedOptions[0]) : '', ...meta };
  }
  return { value: selectedOptions.map(toValue), ...meta };
};

/**
 * Reads the variables published by ES|QL controls from the `config` of each saved control, for code with no live control.
 * `columnTypes` gives the column type of a query-based control's values by variable name, which a live control reads from its query.
 */
export const getESQLControlVariablesFromState = (
  controlStates: ReadonlyArray<unknown>,
  columnTypes: Readonly<Record<string, string>> = {}
): ESQLControlVariable[] =>
  controlStates.flatMap((state) => {
    if (!isRecord(state)) return [];

    const {
      variable_name: key,
      variable_type: type,
      selected_options: selectedOptions,
      single_select: singleSelect,
      control_type: controlType,
      allow_any: allowAny,
    } = state;
    if (typeof key !== 'string' || key === '' || typeof type !== 'string') return [];

    const options = (Array.isArray(selectedOptions) ? selectedOptions : []).filter(
      (option): option is string | number => ['string', 'number'].includes(typeof option)
    );
    // Like a live control: cast by the column type of its query when it is known, else guess from the value.
    const columnType = controlType === EsqlControlType.STATIC_VALUES ? undefined : columnTypes[key];

    return [
      {
        key,
        type: type as ESQLVariableType,
        ...getESQLControlSelection(
          // A control is single-select unless it says otherwise.
          {
            selectedOptions: options,
            singleSelect: singleSelect !== false,
            allowAny: allowAny === true,
          },
          (option) => castOption(option, columnType)
        ),
      },
    ];
  });
