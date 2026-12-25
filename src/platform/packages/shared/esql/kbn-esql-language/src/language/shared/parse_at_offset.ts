/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLCallbacks } from '@kbn/esql-types';
import { Parser } from '@elastic/esql';
import type { ESQLAstAllCommands, ESQLAstQueryExpression } from '@elastic/esql/types';
import { getBracketsToClose } from '../../commands/definitions/utils/ast';
import { getColumnsByTypeRetriever, type GetColumnMapFn } from './columns_retrieval_helpers';
import { findSubquery } from './subqueries_helpers';
import { getQueryForFields } from './get_query_for_fields';

/**
 * Corrects the query syntax by closing any unclosed brackets and removing incomplete args.
 */
export function correctQueryAtOffset(query: string, offset: number): string {
  // Dispose any following commands after the current offset
  const nextPipeIndex = query.indexOf('|', offset);
  if (nextPipeIndex !== -1) {
    query = query.substring(0, nextPipeIndex);
  }

  // Close any pending to be closed bracket
  const bracketsToAppend = getBracketsToClose(query);
  query += bracketsToAppend.join('');

  // Replace partially written function arguments: ,) with )
  // It preserves the spaces in the query: func(arg1,   ) => func(arg1   )
  query = query.replace(/,(\s*)\)/g, '$1)');

  return query;
}

/**
 * Parses a query that may be incomplete at the cursor and finds the command the cursor is in.
 */
export const parseAtOffset = (
  fullText: string,
  offset: number
): { root: ESQLAstQueryExpression; commandAtOffset: ESQLAstAllCommands | undefined } => {
  const { root } = Parser.parse(correctQueryAtOffset(fullText, offset));
  const commandAtOffset = [...root.commands].reverse().find((cmd) => offset >= cmd.location.min);

  return { root, commandAtOffset };
};

/**
 * Returns the column map getter of the query, or subquery, that contains the cursor.
 */
export const getColumnMapAtOffset = (
  fullText: string,
  root: ESQLAstQueryExpression,
  offset: number,
  callbacks?: ESQLCallbacks
): GetColumnMapFn => {
  const { subQuery } = findSubquery(root, offset);

  return getColumnsByTypeRetriever(
    getQueryForFields(fullText, subQuery ?? root),
    fullText,
    callbacks
  ).getColumnMap;
};
