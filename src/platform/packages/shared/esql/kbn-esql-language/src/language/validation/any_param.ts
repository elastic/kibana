/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { isFunctionExpression, isList, Parser, Walker } from '@elastic/esql';
import type { ESQLAstItem, ESQLAstQueryExpression, ESQLParamLiteral } from '@elastic/esql/types';
import { ESQLVariableType, type ESQLCallbacks } from '@kbn/esql-types';
import { EsqlFunctionNames } from '../../commands/definitions/generated/function_names';
import { errors } from '../../commands/definitions/utils';
import { getVariablePrefix } from '../../commands/definitions/utils/autocomplete/helpers';
import type { ESQLMessage } from '../../commands';

const ANY_MULTI_VALUE_OPERATORS = [EsqlFunctionNames.MV_CONTAINS, EsqlFunctionNames.MV_INTERSECTS];
const ANY_OPERATORS = [
  EsqlFunctionNames.EQUALS,
  EsqlFunctionNames.IN,
  ...ANY_MULTI_VALUE_OPERATORS,
];
const ANY_CONDITIONS = new Set<string>([...ANY_OPERATORS, EsqlFunctionNames.IS_NULL]);

/**
 * The operators and functions that take a variable on "Any", as a list to show in messages.
 * @param isMultiValue Only the ones that work with a variable that holds several values.
 */
export const getAnyOperatorsText = (isMultiValue = false): string =>
  new Intl.ListFormat(i18n.getLocale(), { type: 'disjunction' }).format(
    (isMultiValue ? ANY_MULTI_VALUE_OPERATORS : ANY_OPERATORS).map((name) => name.toUpperCase())
  );

const getFilterUses = (node: ESQLAstItem): ESQLAstItem[] => {
  if (!isFunctionExpression(node)) {
    return [];
  }
  if (node.name === 'and' || node.name === 'or') {
    return node.args.flatMap(getFilterUses);
  }
  if (node.name === EsqlFunctionNames.IN) {
    const [, list] = node.args;
    return isList(list) ? list.values : [];
  }
  return ANY_CONDITIONS.has(node.name) ? node.args : [];
};

/**
 * Uses of a variable where the "Any" value is not supported. It is supported in a `WHERE` condition made of
 * `==`, `IN`, `MV_CONTAINS`, `MV_INTERSECTS` or `IS NULL` joined by `AND`/`OR`. Elasticsearch also takes it as a
 * `STATS ... BY` key, which controls do not offer.
 */
const getUnsupportedAnyParams = (
  root: ESQLAstQueryExpression,
  variable: string
): ESQLParamLiteral[] => {
  const supported = new Set(
    Walker.commands(root)
      .filter(({ name }) => name === 'where')
      .flatMap(({ args }) => getFilterUses(args[0]))
  );
  return Walker.params(root).filter((param) => param.text === variable && !supported.has(param));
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
  root: ESQLAstQueryExpression,
  variables: ReturnType<NonNullable<ESQLCallbacks['getVariables']>>
): ESQLMessage[] =>
  (variables ?? [])
    .filter(({ meta }) => meta?.allowsAny)
    .flatMap(({ key, type }) => {
      const isMultiValue = type === ESQLVariableType.MULTI_VALUES;
      return getUnsupportedAnyParams(root, `${getVariablePrefix(type)}${key}`).map(
        ({ location, text }) =>
          errors.byId('anyParamUnsupported', location, {
            name: text,
            operators: getAnyOperatorsText(isMultiValue),
            isMultiValue,
          })
      );
    });
