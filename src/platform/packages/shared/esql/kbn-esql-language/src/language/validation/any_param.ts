/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  isColumn,
  isFunctionExpression,
  isList,
  isOptionNode,
  isParamLiteral,
  Parser,
  Walker,
} from '@elastic/esql';
import type { ESQLAstItem, ESQLCommand, ESQLParamLiteral } from '@elastic/esql/types';
import type { ESQLCallbacks } from '@kbn/esql-types';
import { errors } from '../../commands/definitions/utils';
import { getVariablePrefix } from '../../commands/definitions/utils/autocomplete/helpers';
import type { ESQLMessage } from '../../commands';

const ANY_CONDITIONS = new Set(['==', 'mv_contains', 'mv_intersects', 'is null']);
const GROUPING_COMMANDS = new Set(['stats', 'inline stats']);

type QueryAst = Parameters<typeof Walker.commands>[0];

/**
 * Uses of a variable where Elasticsearch rejects the "Any" value. It accepts it in a `WHERE` condition made of
 * `==`, `IN`, `MV_CONTAINS`, `MV_INTERSECTS` or `IS NULL` joined by `AND`/`OR`, and as an unnamed `STATS ... BY` key.
 */
const getUnsupportedAnyParams = (root: QueryAst, variable: string): ESQLParamLiteral[] => {
  const getFilterUses = (node: ESQLAstItem): ESQLAstItem[] => {
    if (Array.isArray(node) || !isFunctionExpression(node)) {
      return [];
    }
    if (node.name === 'and' || node.name === 'or') {
      return node.args.flatMap(getFilterUses);
    }
    if (node.name === 'in') {
      const [, list] = node.args;
      return !Array.isArray(list) && isList(list) ? list.values : [];
    }
    return ANY_CONDITIONS.has(node.name) ? node.args : [];
  };

  const getGroupingUses = ({ args }: ESQLCommand): ESQLAstItem[] => {
    const by = args.find((arg) => !Array.isArray(arg) && isOptionNode(arg) && arg.name === 'by');
    if (!by || Array.isArray(by) || !isOptionNode(by)) {
      return [];
    }
    const variableKeys = by.args.flatMap((key) =>
      !Array.isArray(key) && isColumn(key) && key.args.some(isParamLiteral) ? key.args : []
    );
    // Elasticsearch drops the key only when the command keeps an aggregate or another key,
    // and another variable key can be dropped too
    const keepsSomething = args.length > 1 || by.args.length > variableKeys.length;
    return keepsSomething ? variableKeys : [];
  };

  const supported = new Set<ESQLAstItem>(
    Walker.commands(root).flatMap((command) => {
      if (command.name === 'where') {
        return getFilterUses(command.args[0]);
      }
      return GROUPING_COMMANDS.has(command.name) ? getGroupingUses(command) : [];
    })
  );

  return Walker.params(root).filter(
    (param) => isParamLiteral(param) && param.text === variable && !supported.has(param)
  );
};

/**
 * Whether every use of a variable in a query is one where Elasticsearch accepts the "Any" value.
 * A query that does not use the variable supports it.
 * @param variable The variable as written in the query, with its `?` or `??` prefix.
 */
export const isAnySupportedForVariable = (esql: string, variable: string): boolean =>
  getUnsupportedAnyParams(Parser.parse(esql).root, variable).length === 0;

/** Warns where a variable whose control allows "Any" is used in a way Elasticsearch rejects for that value. */
export const validateAnyParams = (
  root: QueryAst,
  variables: ReturnType<NonNullable<ESQLCallbacks['getVariables']>>
): ESQLMessage[] =>
  (variables ?? [])
    .filter(({ meta }) => meta?.allowsAny)
    .flatMap(({ key, type }) => getUnsupportedAnyParams(root, `${getVariablePrefix(type)}${key}`))
    .map(({ location, text }) => errors.byId('anyParamUnsupported', location, { name: text }));
