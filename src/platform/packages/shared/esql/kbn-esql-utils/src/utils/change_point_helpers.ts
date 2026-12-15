/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { Parser, WrappingPrettyPrinter, isColumn, isOptionNode } from '@elastic/esql';
import { CommandNames } from '@kbn/esql-language';
import type {
  ESQLAstChangePointCommand,
  ESQLAstQueryExpression,
  ESQLAstCommand,
  ESQLCommandOption,
} from '@elastic/esql/types';
import { escapeStringValue } from './append_to_query/utils';
import { replaceColumnNamesIfRenamed } from './query_parsing_helpers';
import { sanitazeESQLInput } from './sanitaze_input';

/**
 * Detects top-level CHANGE_POINT commands so the Discover profile only activates for direct
 * change-point queries.
 * @param esql - The ES|QL query string
 */
export const hasChangePointCommand = (esql?: string): boolean => {
  if (!esql) return false;
  try {
    const { root } = Parser.parse(esql);
    return root.commands.some((cmd) => cmd.name === CommandNames.CHANGE_POINT);
  } catch {
    return false;
  }
};

/**
 * Output column names for the CHANGE_POINT command (type and pvalue).
 * Defaults are 'type' and 'pvalue' unless the query uses AS type_name, pvalue_name, and
 * later RENAME commands are followed left to right, as Elasticsearch applies them.
 * These are needed to find annotation columns in the returned datatable.
 * @param esql - The ES|QL query string
 * @returns Object with typeColumn and pvalueColumn names, or undefined if no CHANGE_POINT command
 */
export const getChangePointOutputColumnNames = (
  esql?: string
): { typeColumn: string; pvalueColumn: string } | undefined => {
  if (!esql) return undefined;
  try {
    const { root } = Parser.parse(esql);
    const cpIndex = root.commands.findIndex((c) => c.name === CommandNames.CHANGE_POINT);
    if (cpIndex < 0) return undefined;
    const cp = root.commands[cpIndex] as ESQLAstChangePointCommand;
    // Only renames after CHANGE_POINT can affect its output columns.
    const [typeColumn, pvalueColumn] = replaceColumnNamesIfRenamed(
      { ...root, commands: root.commands.slice(cpIndex + 1) },
      [cp.target?.type?.parts?.join('.') ?? 'type', cp.target?.pvalue?.parts?.join('.') ?? 'pvalue']
    );

    return { typeColumn, pvalueColumn };
  } catch {
    return undefined;
  }
};

/**
 * Metric (value) and time column names from the first CHANGE_POINT in the query (same rule as
 * {@link getChangePointOutputColumnNames}).
 * These names are needed to build the supporting line-chart query and pick timestamps from rows.
 */
export const getChangePointSeriesColumns = (
  esql?: string
): { valueColumn: string; timeColumn: string } | undefined => {
  if (!esql) return undefined;
  try {
    const { root } = Parser.parse(esql);
    const cp = root.commands.find((c) => c.name === CommandNames.CHANGE_POINT) as
      | ESQLAstChangePointCommand
      | undefined;
    if (!cp?.value?.parts?.length) return undefined;
    const valueColumn = cp.value.parts.join('.');
    const timeColumn = cp.key?.parts?.length ? cp.key.parts.join('.') : '@timestamp';
    return { valueColumn, timeColumn };
  } catch {
    return undefined;
  }
};

/**
 * Column names from `CHANGE_POINT ... BY col[, col]` on the first top-level CHANGE_POINT command.
 */
export const getChangePointByColumns = (esql?: string): string[] | undefined => {
  if (!esql) return undefined;
  try {
    const { root } = Parser.parse(esql);
    const cp = root.commands.find((c) => c.name === CommandNames.CHANGE_POINT) as
      | ESQLAstChangePointCommand
      | undefined;
    if (!cp) return undefined;
    const byOption = cp.args.find((arg) => isOptionNode(arg) && arg.name === 'by') as
      | ESQLCommandOption
      | undefined;
    if (!byOption) return undefined;
    const cols = byOption.args.filter(isColumn).map((c) => c.parts.join('.'));
    return cols.length ? cols : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Default change point table columns: the split (BY) columns, then type, the caller's Summary
 * column, and pvalue, using the final names after later RENAME commands.
 * @param esql - The ES|QL query string
 * @param summaryColumn - The Summary column id, inserted between type and pvalue
 */
export const getChangePointTableColumns = (esql: string, summaryColumn: string): string[] => {
  const fallback = ['type', summaryColumn, 'pvalue'];
  try {
    const { root } = Parser.parse(esql);
    const cpIndex = root.commands.findIndex((c) => c.name === CommandNames.CHANGE_POINT);
    if (cpIndex < 0) return fallback;
    const cp = root.commands[cpIndex] as ESQLAstChangePointCommand;
    const byOption = cp.args.find((arg) => isOptionNode(arg) && arg.name === 'by') as
      | ESQLCommandOption
      | undefined;
    const byColumns = byOption?.args.filter(isColumn).map((c) => c.parts.join('.')) ?? [];
    const [typeColumn, pvalueColumn, ...renamedByColumns] = replaceColumnNamesIfRenamed(
      { ...root, commands: root.commands.slice(cpIndex + 1) },
      [
        cp.target?.type?.parts?.join('.') ?? 'type',
        cp.target?.pvalue?.parts?.join('.') ?? 'pvalue',
        ...byColumns,
      ]
    );
    return [...new Set([...renamedByColumns, typeColumn, summaryColumn, pvalueColumn])];
  } catch {
    return fallback;
  }
};

// Entity filters need readable identifiers when possible, and escaped backticks when not.
export const formatEsqlIdentifier = (columnId: string): string => {
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(columnId)) {
    return columnId;
  }
  return sanitazeESQLInput(columnId) ?? `\`${columnId.replace(/`/g, '``')}\``;
};

// Formats a JS value as an ES|QL literal. Returns undefined when the value is missing
export const formatEsqlLiteral = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value === 'string') {
    return escapeStringValue(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return escapeStringValue(value.toISOString());
  }
  return escapeStringValue(String(value));
};

/** Builds a WHERE fragment for one grouping column, including rows with a missing value. */
export const formatEsqlEntityPredicate = (columnId: string, value: unknown): string => {
  const identifier = formatEsqlIdentifier(columnId);
  const lit = formatEsqlLiteral(value);
  return lit === undefined ? `${identifier} IS NULL` : `${identifier} == ${lit}`;
};

/**
 * Narrows the line-chart ES|QL to a specific entity row by appending a {@code | WHERE} clause.
 */
export const appendEntityFiltersToChangePointLineEsql = (
  lineEsql: string,
  row: Readonly<Record<string, unknown>>,
  entityColumnIds: readonly string[]
): string => {
  if (!entityColumnIds.length) return lineEsql;
  const predicates = entityColumnIds.map((col) => formatEsqlEntityPredicate(col, row[col]));
  return `${lineEsql} | WHERE ${predicates.join(' AND ')}`;
};

// Removes SORT immediately before CHANGE_POINT because Lens can sort the line data itself.
const stripTrailingSortCommands = <T extends { name?: string }>(commands: T[]): T[] => {
  const next = [...commands];
  while (next.length > 0 && next[next.length - 1]?.name === 'sort') {
    next.pop();
  }
  return next;
};

// Pretty-printers may emit multiline ES|QL; normalize it for embedding in Lens attributes.
const normalizePrintedEsql = (printed: string): string =>
  printed
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(' ');

/**
 * Narrows a CHANGE_POINT query to one series by inserting a WHERE after the command before
 * CHANGE_POINT. Comments and spacing between that command and CHANGE_POINT stay in place.
 * Returns the original query when there are no entity columns. Returns undefined for invalid
 * queries, queries without a top-level CHANGE_POINT, and FORK queries.
 */
export const narrowChangePointEsqlToEntity = (
  esql: string,
  row: Readonly<Record<string, unknown>>,
  entityColumnIds: readonly string[]
): string | undefined => {
  if (!esql) return undefined;
  try {
    const { root } = Parser.parse(esql);
    if (root.commands.some((command) => command.name === 'fork')) return undefined;

    const changePointIndex = root.commands.findIndex(
      (command) => command.name === CommandNames.CHANGE_POINT
    );
    const previousCommand = root.commands[changePointIndex - 1];
    if (changePointIndex < 1 || !previousCommand?.location) return undefined;
    if (!entityColumnIds.length) return esql;

    const predicates = entityColumnIds.map((columnId) =>
      formatEsqlEntityPredicate(columnId, row[columnId])
    );
    // location.max is the command's last character, so the pipe and any comment stay with CHANGE_POINT.
    const insertAt = previousCommand.location.max + 1;
    return `${esql.slice(0, insertAt)} | WHERE ${predicates.join(' AND ')}${esql.slice(insertAt)}`;
  } catch {
    return undefined;
  }
};

/**
 * Builds the ES|QL used as the Lens line-chart dataset: pipeline before CHANGE_POINT (trailing SORT
 * removed).
 * FORK queries are intentionally unsupported for line-series extraction.
 */
export const buildChangePointLineDataQuery = (esql?: string): string | undefined => {
  if (!esql) return undefined;
  try {
    const { root } = Parser.parse(esql);
    if (root.commands.some((c) => c.name === 'fork')) return undefined;

    const cpIdx = root.commands.findIndex((c) => c.name === CommandNames.CHANGE_POINT);
    if (cpIdx < 0) return undefined;
    const prefix = stripTrailingSortCommands(root.commands.slice(0, cpIdx) as ESQLAstCommand[]);
    const synthetic: ESQLAstQueryExpression = { ...root, commands: prefix };
    return normalizePrintedEsql(WrappingPrettyPrinter.print(synthetic));
  } catch {
    return undefined;
  }
};
