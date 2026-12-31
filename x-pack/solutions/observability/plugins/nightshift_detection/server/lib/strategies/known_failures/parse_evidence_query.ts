/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash';
import {
  BasicPrettyPrinter,
  Parser,
  Walker,
  esql as composeEsql,
  isColumn,
  isFunctionExpression,
  isParens,
} from '@elastic/esql';
import type { ComposerQuery } from '@elastic/esql';
import type { ESQLCommand } from '@elastic/esql/types';
import {
  COLUMN_PROJECTIONS,
  OUTPUT_ONLY_COMMANDS,
  SHAPING_COMMANDS,
  readsTimestamp,
} from '../esql_command_semantics';

const TEXT_FILTER_FUNCTIONS = new Set(['match', 'match_phrase', 'like', 'rlike']);

export interface EvidenceLines {
  /** FROM, filters and time range as text so each read can build its own mutable query. */
  population: string;
  settings: Record<string, string | number | boolean>;
  /**
   * The query's KEEP and DROP, to reapply to every read. Empty for a `series`: its query counts
   * lines, so it does not carry the indicator's field choice and its reads show every field.
   */
  projection: string[];
  kind: 'lines' | 'series';
  textFilterField?: string;
}

const commandNames = (commands: ESQLCommand[]): string =>
  uniq(commands.map(({ name }) => name.toUpperCase())).join(', ');

const findTextFilterField = (filters: ESQLCommand[]): string | undefined => {
  for (const filter of filters) {
    const match = Walker.find(
      filter,
      // The parser lowercases function names but preserves quoting backticks.
      (node) =>
        isFunctionExpression(node) &&
        (TEXT_FILTER_FUNCTIONS.has(node.name.replaceAll('`', '')) ||
          // `:` is also other syntax; only its binary form is the match operator.
          (node.name === ':' && node.subtype === 'binary-expression'))
    );
    const [column] = match && isFunctionExpression(match) ? match.args : [];
    if (column && !Array.isArray(column) && isColumn(column)) {
      return column.parts.join('.');
    }
  }
  return undefined;
};

/** Recover the population and field restrictions of a compiled evidence query. */
export const parseEvidenceQuery = (
  query: string,
  { includeTimeRange = true }: { includeTimeRange?: boolean } = {}
): EvidenceLines | { reason: string } => {
  let lines: ComposerQuery;
  try {
    lines = composeEsql(query);
  } catch {
    return { reason: 'does not parse as ES|QL' };
  }
  const settings = lines.getSetInstructionRecord();
  const otherSettings = Object.keys(settings).filter((name) => name !== 'project_routing');
  if (otherSettings.length > 0) {
    return { reason: `sets ${otherSettings.join(', ')}` };
  }
  const { commands } = lines.ast;
  const [from] = commands;
  if (from?.name !== 'from') {
    return { reason: 'does not start with FROM' };
  }
  if (from.args.some(isParens)) {
    return { reason: 'reads from a subquery' };
  }
  // Indicators cannot filter @timestamp themselves, so the first such WHERE is the compiler's.
  const timeRangeIndex = commands.findIndex(
    (command) => command.name === 'where' && readsTimestamp(command)
  );
  if (timeRangeIndex < 0) {
    return { reason: 'has no time range on @timestamp' };
  }
  const filters = commands.slice(1, timeRangeIndex);
  const notFilters = filters.filter(({ name }) => name !== 'where');
  if (notFilters.length > 0) {
    return { reason: `uses ${commandNames(notFilters)} before its time range` };
  }
  const after = commands.slice(timeRangeIndex + 1);
  const statsIndex = after.findIndex(({ name }) => name === 'stats');
  const readingCommands = statsIndex < 0 ? after : after.slice(0, statsIndex);
  // A LIMIT caps the output of a lines query, but before STATS it changes which lines are counted.
  const allowedCommands = statsIndex < 0 ? SHAPING_COMMANDS : OUTPUT_ONLY_COMMANDS;
  const changing = readingCommands.filter(({ name }) => !allowedCommands.has(name));
  if (changing.length > 0) {
    return {
      reason: `uses ${commandNames(changing)} after its time range, which could change which lines it reads`,
    };
  }
  const projection = readingCommands
    .filter(({ name }) => COLUMN_PROJECTIONS.has(name))
    .map((command) => BasicPrettyPrinter.command(command));
  const textFilterField = findTextFilterField(filters);
  // Sliced by position, not printed: printing drops parentheses that change what a filter matches
  // and rounds large integers. Positions count code points, not UTF-16 units.
  // Only the parser's nodes carry positions; the composer's do not.
  const codePoints = Array.from(query);
  const population = Parser.parse(query)
    .root.commands.slice(0, includeTimeRange ? timeRangeIndex + 1 : timeRangeIndex)
    .map(({ location }) => codePoints.slice(location.min, location.max + 1).join(''))
    .join(' | ');
  return {
    population,
    settings,
    projection,
    kind: statsIndex < 0 ? 'lines' : 'series',
    ...(textFilterField === undefined ? {} : { textFilterField }),
  };
};
