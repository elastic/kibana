/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLAstCommand, ESQLAstItem } from '@elastic/esql/types';
import { Parser } from '@elastic/esql';
import { sanitazeESQLInput } from '../sanitaze_input';

type SortDirection = 'asc' | 'desc';
export type QuerySort = Array<[string, SortDirection]>;

const getCommandText = (queryString: string, command: ESQLAstCommand): string =>
  queryString.slice(command.location.min, command.location.max + 1);

/** The SORT that decides the order of the result: the last command, or the one before a final LIMIT */
const findSortCommandIndex = (commands: ESQLAstCommand[]): number => {
  const lastIndex = commands.length - 1;
  const candidateIndex = commands[lastIndex]?.name === 'limit' ? lastIndex - 1 : lastIndex;
  return commands[candidateIndex]?.name === 'sort' ? candidateIndex : -1;
};

const getColumnName = (item: ESQLAstItem): string | undefined => {
  if (Array.isArray(item) || typeof item !== 'object') return undefined;
  if (item.type === 'column') return item.name;
  if (item.type === 'order') return getColumnName(item.args[0]);
  return undefined;
};

/**
 * Reads the sorting of a query: the `[field, direction]` pairs of the SORT that decides the
 * order of the result (the last one, or the one before a final LIMIT), as the columns of a
 * table show it. Returns `[]` when the sort is not made of plain columns.
 */
export const getSortFromQuery = (queryString: string): QuerySort => {
  const { root, errors } = Parser.parse(queryString);
  const sortIndex = errors.length > 0 ? -1 : findSortCommandIndex(root.commands);
  if (sortIndex === -1) return [];

  const sort: QuerySort = [];
  for (const arg of root.commands[sortIndex].args) {
    const field = getColumnName(arg);
    if (field === undefined) return [];
    const direction = !Array.isArray(arg) && arg.type === 'order' && arg.order === 'DESC';
    sort.push([field, direction ? 'desc' : 'asc']);
  }
  return sort;
};

/**
 * Sets the sorting of a query, like a click on the column headers of a table does. It replaces
 * the SORT that decides the order of the result, or adds one before a trailing LIMIT, so the
 * limit keeps the first rows of the sorted result. An empty `sort` removes it. The text of every
 * command is kept as it is, the pipes between them are rewritten on new lines.
 */
export const upsertSortInQuery = (queryString: string, sort: Array<[string, string]>): string => {
  const sortCommand = sort.length
    ? `SORT ${sort
        .map(
          ([field, direction]) =>
            `${sanitazeESQLInput(field)} ${direction.toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`
        )
        .join(', ')}`
    : undefined;

  const { root, errors } = Parser.parse(queryString);
  if (errors.length > 0) {
    return sortCommand ? `${queryString.trimEnd()}\n| ${sortCommand}` : queryString;
  }

  const commandTexts = root.commands.map((command) => getCommandText(queryString, command));
  const sortIndex = findSortCommandIndex(root.commands);
  const hasLimit = root.commands[root.commands.length - 1]?.name === 'limit';

  if (sortIndex !== -1) {
    commandTexts.splice(sortIndex, 1, ...(sortCommand ? [sortCommand] : []));
  } else if (sortCommand) {
    commandTexts.splice(hasLimit ? commandTexts.length - 1 : commandTexts.length, 0, sortCommand);
  }

  return commandTexts.join('\n| ');
};
