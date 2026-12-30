/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, Walker, isColumn, isFunctionExpression } from '@elastic/esql';
import type { ESQLAstItem, ESQLCommand } from '@elastic/esql/types';

// The parser lowercases command names. Unknown commands must stay outside these allowlists.
export const COLUMN_PROJECTIONS: ReadonlySet<string> = new Set(['keep', 'drop']);
export const OUTPUT_ONLY_COMMANDS: ReadonlySet<string> = new Set([...COLUMN_PROJECTIONS, 'sort']);
// LIMIT preserves column meaning but changes the population, so it cannot be ignored for counts.
export const SHAPING_COMMANDS: ReadonlySet<string> = new Set([...OUTPUT_ONLY_COMMANDS, 'limit']);

const isTimestamp = (node: unknown): boolean =>
  isColumn(node) && node.parts.join('.') === '@timestamp';

export const readsTimestamp = (command: ESQLCommand): boolean =>
  Walker.find(command, isTimestamp) !== undefined;

/** Whether the filters right after the query's `FROM` bound `@timestamp` on both sides. */
export const hasTimeRange = (query: string): boolean => {
  const [, ...commands] = Parser.parse(query).root.commands;
  const firstOther = commands.findIndex(({ name }) => name !== 'where');
  const filters = firstOther < 0 ? commands : commands.slice(0, firstOther);
  // Only what every row must meet: a bound under an `OR` or a `NOT` does not narrow the read.
  const conditions = filters.flatMap(({ args }) => args.flatMap(toConjuncts));
  const comparesTimestamp = (operators: string[]) =>
    conditions.some(
      (node) =>
        isFunctionExpression(node) && operators.includes(node.name) && isTimestamp(node.args[0])
    );
  return comparesTimestamp(['>', '>=']) && comparesTimestamp(['<', '<=']);
};

const toConjuncts = (node: ESQLAstItem): ESQLAstItem[] =>
  isFunctionExpression(node) && node.name === 'and' ? node.args.flatMap(toConjuncts) : [node];
