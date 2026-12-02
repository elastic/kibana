/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EsqlQuery, isFunctionExpression, isIdentifier, Walker } from '@elastic/esql';
import type { ESQLAstQueryExpression } from '@elastic/esql/types';
import { FunctionNames, SettingNames } from '@kbn/esql-language';

const isTsQuery = ({ commands }: ESQLAstQueryExpression): boolean =>
  commands.some(({ name }) => name === 'ts');

/** Exemplars share the chart's Y axis, which only matches their raw values on percentile charts. */
const plotsPercentiles = (ast: ESQLAstQueryExpression): boolean =>
  Walker.hasFunction(ast, FunctionNames.PERCENTILE);

/** A query with its own `SET exemplars` already returns exemplars. */
const hasExemplarsSetting = ({ header = [] }: ESQLAstQueryExpression): boolean =>
  header.some((instruction) =>
    instruction.args.some(
      (setting) =>
        isFunctionExpression(setting) &&
        setting.args.some((arg) => isIdentifier(arg) && arg.name === SettingNames.EXEMPLARS)
    )
  );

/** Only `TS` queries that plot percentiles and don't set exemplars themselves. */
export const isExemplarsQuery = (esql: string): boolean => {
  const { ast } = EsqlQuery.fromSrc(esql);
  return isTsQuery(ast) && plotsPercentiles(ast) && !hasExemplarsSetting(ast);
};

export const getExemplarsQuery = (esql: string): string =>
  `SET ${SettingNames.EXEMPLARS}=true;\n${esql}`;
