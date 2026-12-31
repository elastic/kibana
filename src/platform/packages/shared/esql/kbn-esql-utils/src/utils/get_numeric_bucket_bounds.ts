/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  isAssignment,
  isColumn,
  isDoubleLiteral,
  isFunctionExpression,
  isIntegerLiteral,
  isOptionNode,
  isParamLiteral,
  singleItems,
} from '@elastic/esql';
import type { ESQLAstItem } from '@elastic/esql/types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { parseEsqlCached } from './parse_esql_cached';

export interface NumericBucketBounds {
  from: number;
  to: number;
}

type ColumnDefinition = [name: string, bounds: NumericBucketBounds | undefined];

const BUCKET_FUNCTIONS = ['bucket', 'bin'];

const getNumericValue = (
  node: ESQLAstItem | undefined,
  esqlVariables: readonly ESQLControlVariable[]
): number | undefined => {
  if (isIntegerLiteral(node) || isDoubleLiteral(node)) {
    return node.value;
  }
  if (isParamLiteral(node) && node.paramKind === '?') {
    const value = esqlVariables.find(({ key }) => key === node.value)?.value;
    return typeof value === 'number' ? value : undefined;
  }
};

const getBounds = (
  expression: ESQLAstItem | undefined,
  esqlVariables: readonly ESQLControlVariable[]
): NumericBucketBounds | undefined => {
  // Renames (`b AS c`, `c = b`) stop here too. Elasticsearch drops the bucket metadata of a renamed
  // column, so it is no longer treated as a histogram and its bounds would not be used.
  if (!isFunctionExpression(expression) || !BUCKET_FUNCTIONS.includes(expression.name)) {
    return;
  }
  // BUCKET(field, buckets, from, to): the two-argument form has no bounds.
  const [, , fromArg, toArg] = expression.args;
  const from = getNumericValue(fromArg, esqlVariables);
  const to = getNumericValue(toArg, esqlVariables);

  return from !== undefined && to !== undefined ? { from, to } : undefined;
};

/**
 * Returns the numeric `from` and `to` of the `BUCKET` groupings in a query, by result column name.
 * Bounds other than number literals and `?param` values are skipped.
 */
export const getNumericBucketBounds = (
  query: string,
  esqlVariables: readonly ESQLControlVariable[] = []
): Map<string, NumericBucketBounds> => {
  const { root } = parseEsqlCached(query);

  const definitions = root.commands
    // Options such as BY hold their own list of expressions.
    .flatMap(({ args }) => args.flatMap((arg) => (isOptionNode(arg) ? arg.args : arg)))
    .flatMap((expression): ColumnDefinition[] => {
      if (isAssignment(expression)) {
        const [target, value] = singleItems(expression.args);
        return isColumn(target) ? [[target.parts.join('.'), getBounds(value, esqlVariables)]] : [];
      }
      if (isFunctionExpression(expression)) {
        // Without an alias, Elasticsearch names the column after the expression as typed in the query.
        // `expression.text` is reprinted without spaces, so it would not match the response column.
        const { min, max } = expression.location;
        return [[query.substring(min, max + 1), getBounds(expression, esqlVariables)]];
      }
      return [];
    });

  // A Map keeps the last definition of each column, so one without bounds replaces earlier ones.
  return new Map(
    [...new Map(definitions)].flatMap(([name, bounds]): Array<[string, NumericBucketBounds]> =>
      bounds ? [[name, bounds]] : []
    )
  );
};
