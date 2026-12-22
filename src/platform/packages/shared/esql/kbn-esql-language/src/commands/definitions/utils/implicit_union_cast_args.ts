/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isColumn, isIdentifier } from '@elastic/esql';
import type { ESQLAstItem, ESQLColumn, ESQLIdentifier } from '@elastic/esql/types';
import { castEsToKbnFieldTypeName, KBN_FIELD_TYPES } from '@kbn/field-types';
import { implicitUnionCasts } from '@elastic/esql-definitions/implicit-union-casts';
import type { ESQLColumnData } from '../../registry/types';
import { comparisonFunctions } from '../all_operators';
import { EsqlFunctionNames } from '../generated/function_names';
import { isFieldType, type SupportedDataType } from '../types';
import { getColumnForASTNode } from './columns';

const COMPARISON_FUNCTION_NAMES: ReadonlyMap<string, string> = new Map(
  comparisonFunctions.map(({ name }) => {
    const [enumKey] = Object.entries(EsqlFunctionNames).find(([, value]) => value === name) ?? [];
    return [name, (enumKey ?? name).toLowerCase()];
  })
);

const isNumericOriginalType = (type: string): boolean =>
  castEsToKbnFieldTypeName(type) === KBN_FIELD_TYPES.NUMBER;

/**
 * Returns the type Elasticsearch reads a conflicting column as when `functionName` is called on it,
 * or `undefined` when no implicit union cast applies. A cast applies when the column's original types
 * are the cast input type plus at least one numeric type and nothing else, and the column is the
 * function's field argument: the first one, or either operand of a comparison.
 */
const getImplicitUnionCastType = (
  functionName: string,
  argIndex: number,
  column: ESQLColumnData | undefined
): SupportedDataType | undefined => {
  if (!column || column.userDefined || !column.hasConflict) {
    return undefined;
  }

  const lowerCased = functionName.toLowerCase();
  const comparisonName = COMPARISON_FUNCTION_NAMES.get(lowerCased);
  const name = comparisonName ?? lowerCased;

  if (argIndex !== 0 && comparisonName === undefined) {
    return undefined;
  }

  const originalTypes = column.originalTypes ?? [];

  const cast = implicitUnionCasts.find(({ function: castFunction, inputType }) => {
    if (castFunction !== name || !originalTypes.includes(inputType)) {
      return false;
    }

    const others = originalTypes.filter((type) => type !== inputType);

    return others.length > 0 && others.every(isNumericOriginalType);
  });

  return isFieldType(cast?.unionType) ? cast?.unionType : undefined;
};

const asBareColumn = (arg: ESQLAstItem | undefined): ESQLColumn | ESQLIdentifier | undefined => {
  const bare = Array.isArray(arg) ? arg[0] : arg;

  if (!bare || Array.isArray(bare) || (!isColumn(bare) && !isIdentifier(bare))) {
    return undefined;
  }

  return bare;
};

/**
 * Whether the column at `argIndex` of `functionName` is a conflicting column that Elasticsearch
 * implicitly casts for that function.
 */
export const hasImplicitUnionCast = (
  functionName: string,
  argIndex: number,
  column: ESQLColumn | ESQLIdentifier,
  columns: Map<string, ESQLColumnData>
): boolean =>
  getImplicitUnionCastType(functionName, argIndex, getColumnForASTNode(column, { columns })) !==
  undefined;

/**
 * Rewrites bare conflicting column arguments of a function to the type Elasticsearch reads them as.
 */
export const applyImplicitUnionCastArgTypes = (
  functionName: string,
  args: ESQLAstItem[],
  argTypes: Array<SupportedDataType | 'unknown'>,
  columns: Map<string, ESQLColumnData> | undefined
): Array<SupportedDataType | 'unknown'> => {
  if (!columns) {
    return argTypes;
  }

  return argTypes.map((argType, index) => {
    const bare = asBareColumn(args[index]);

    if (!bare) {
      return argType;
    }

    return (
      getImplicitUnionCastType(functionName, index, getColumnForASTNode(bare, { columns })) ??
      argType
    );
  });
};
