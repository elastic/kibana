/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { useState } from 'react';
import type { monaco } from '@kbn/code-editor';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { ESQLVariableType, VariableNamePrefix } from '@kbn/esql-types';
import { TIME_SPAN_UNITS } from '@elastic/esql';
import { css } from '@emotion/react';
import { getVariableNamePrefix } from '@kbn/esql-controls-utils';

function inKnownTimeInterval(timeIntervalUnit: string): boolean {
  return TIME_SPAN_UNITS.some((unit) => unit === timeIntervalUnit.toLowerCase());
}

const getQueryPart = (queryString: string, cursorColumn: number, variable: string) => {
  const queryStringTillCursor = queryString.slice(0, cursorColumn);
  const lastChar = queryStringTillCursor.slice(-1);
  const secondLastChar = queryStringTillCursor.slice(-2, -1);

  if (lastChar === '?') {
    return [
      queryString.slice(0, cursorColumn - 2),
      variable,
      queryString.slice(cursorColumn - 1),
    ].join('');
  } else if (secondLastChar === '?') {
    return [
      queryString.slice(0, cursorColumn - 2),
      variable,
      queryString.slice(cursorColumn - 1),
    ].join('');
  }

  return [
    queryString.slice(0, cursorColumn - 1),
    variable,
    queryString.slice(cursorColumn - 1),
  ].join('');
};

export const updateQueryStringWithVariable = (
  queryString: string,
  variable: string,
  cursorPosition: monaco.Position
) => {
  const cursorColumn = cursorPosition?.column ?? 0;
  const cursorLine = cursorPosition?.lineNumber ?? 0;
  const lines = queryString.split('\n');

  if (lines.length > 1) {
    const queryArray = queryString.split('\n');
    const queryPartToBeUpdated = queryArray[cursorLine - 1];

    const queryWithVariable = getQueryPart(queryPartToBeUpdated, cursorColumn, variable);
    queryArray[cursorLine - 1] = queryWithVariable;
    return queryArray.join('\n');
  }

  return [getQueryPart(queryString, cursorColumn, variable)].join('');
};

export const getQueryForFields = (queryString: string, cursorPosition?: monaco.Position) => {
  const cursorColumn = cursorPosition?.column ?? 0;
  const cursorLine = cursorPosition?.lineNumber ?? 0;
  const lines = queryString.split('\n');

  if (lines.length > 1) {
    const queryArray = queryString.split('\n');
    const lineToBeUpdated = cursorLine - 1;
    return queryArray.slice(0, lineToBeUpdated).join('\n');
  }
  const queryBefore = queryString.slice(0, cursorColumn - 1);
  const pipes = queryBefore.split('|');
  return pipes.slice(0, pipes.length - 1).join('|');
};

export const areValuesIntervalsValid = (values: string[]) => {
  return values.every((value) => {
    // remove digits and empty spaces from the string to get the unit
    const unit = value.replace(/[0-9]/g, '').replace(/\s/g, '');
    return inKnownTimeInterval(unit);
  });
};

export const getVariableSuggestion = (variableType: ESQLVariableType) => {
  switch (variableType) {
    case ESQLVariableType.FIELDS:
      return 'field';
    case ESQLVariableType.FUNCTIONS:
      return 'function';
    case ESQLVariableType.TIME_LITERAL:
      return 'interval';
    case ESQLVariableType.MULTI_VALUES:
      return 'values';
    default:
      return 'variable';
  }
};

export const getRecurrentVariableName = (name: string, existingNames: Set<string>) => {
  let newName = name;
  let i = 1;
  while (existingNames.has(newName)) {
    newName = `${name}${i}`;
    i++;
  }
  return newName;
};

export const flyoutStyles = css({
  '.euiFlyoutBody__overflow': {
    WebkitMaskImage: 'none',
    paddingLeft: 'inherit',
    marginLeft: 'inherit',
    transform: 'initial',
  },
  '.euiFlyoutBody__overflowContent': {
    blockSize: '100%',
  },
});

export const validateVariableName = (variableName: string, prefix: '??' | '?') => {
  let text = variableName
    // variable name can only contain letters, numbers, underscores and questionmarks
    .replace(/[^a-zA-Z0-9_?]/g, '');

  if (!text.startsWith('?')) {
    text = `?${text}`;
  }

  const match = text.match(/^(\?*)/);
  const leadingQuestionMarksCount = match ? match[0].length : 0;

  if (leadingQuestionMarksCount > 2) {
    text = '??'.concat(text.substring(leadingQuestionMarksCount));
  }

  // Remove unnecessary leading underscores
  if (text.charAt(prefix.length) === '_') {
    text = `${prefix}${text.substring(prefix.length + 1)}`;
  }

  return text;
};

export const getVariableTypeFromQuery = (str: string, variableType: ESQLVariableType) => {
  const match = str.match(/^(\?*)/);
  const leadingQuestionMarksCount = match ? match[0].length : 0;
  if (
    leadingQuestionMarksCount === 2 &&
    variableType !== ESQLVariableType.FIELDS &&
    variableType !== ESQLVariableType.FUNCTIONS
  ) {
    return ESQLVariableType.FIELDS;
  }

  if (
    leadingQuestionMarksCount === 1 &&
    variableType !== ESQLVariableType.TIME_LITERAL &&
    variableType !== ESQLVariableType.VALUES &&
    variableType !== ESQLVariableType.MULTI_VALUES
  ) {
    return ESQLVariableType.VALUES;
  }

  return variableType;
};

export const checkVariableExistence = (
  esqlVariables: ESQLControlVariable[],
  variableName: string
): boolean => {
  const variableNameWithoutQuestionmark = variableName.replace(/^\?+/, '');
  const match = variableName.match(/^(\?*)/);
  const leadingQuestionMarksCount = match ? match[0].length : 0;

  return esqlVariables.some((variable) => {
    const prefix = getVariableNamePrefix(variable.type);
    if (leadingQuestionMarksCount === 2) {
      if (prefix === VariableNamePrefix.IDENTIFIER) {
        return variable.key === variableNameWithoutQuestionmark;
      }
      return false;
    }
    if (leadingQuestionMarksCount === 1) {
      if (prefix === VariableNamePrefix.VALUE) {
        return variable.key === variableNameWithoutQuestionmark;
      }
      return false;
    }
    return false;
  });
};

/** Selection a control is saved with: a control that allows "Any" keeps its selection or starts with none, any other selects the first option. */
export const getSelectedOptions = (
  availableOptions: string[],
  allowAny: boolean,
  singleSelect: boolean,
  initialState?: OptionsListESQLControlState
): string[] => {
  if (!allowAny) {
    return [availableOptions[0]];
  }
  const kept = (initialState?.selected_options ?? []).filter((option) =>
    availableOptions.includes(option)
  );
  return singleSelect ? kept.slice(0, 1) : kept;
};

/**
 * State of the "Allow Any" switch of a control form. A control being edited keeps what it was saved with.
 * @param isSupported Whether the variable type takes "Any" at all.
 * @param isSupportedInQuery Whether the query the control is created from takes it; `undefined` without a query.
 * @param defaultValue What a new control starts with when the query does not rule it out.
 */
export const useAllowAny = ({
  isSupported,
  isSupportedInQuery,
  defaultValue,
  initialState,
}: {
  isSupported: boolean;
  isSupportedInQuery: boolean | undefined;
  defaultValue: boolean;
  initialState?: OptionsListESQLControlState;
}) => {
  const [isEnabled, setIsEnabled] = useState<boolean>(
    initialState ? Boolean(initialState.allow_any) : defaultValue
  );
  const isDisabled = isSupportedInQuery === false;
  return {
    allowAny: isSupported && isEnabled && !isDisabled,
    isAllowAnyDisabled: isDisabled,
    setAllowAny: setIsEnabled,
  };
};
