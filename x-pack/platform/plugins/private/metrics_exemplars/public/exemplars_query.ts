/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EsqlQuery, isFunctionExpression, isIdentifier } from '@elastic/esql';
import type { ESQLAstQueryExpression } from '@elastic/esql/types';
import { SettingNames } from '@kbn/esql-language';
import { queryHasStatsCommand, queryHasTsSourceCommand } from '@kbn/lens-common';

/** A query with its own `SET exemplars` already returns exemplars. */
const hasExemplarsSetting = ({ header = [] }: ESQLAstQueryExpression): boolean =>
  header.some((instruction) =>
    instruction.args.some(
      (setting) =>
        isFunctionExpression(setting) &&
        setting.args.some((arg) => isIdentifier(arg) && arg.name === SettingNames.EXEMPLARS)
    )
  );

/** Elasticsearch returns exemplars for `TS … | STATS` queries; skip ones that already set them. */
export const isExemplarsQuery = (esql: string): boolean =>
  queryHasTsSourceCommand(esql) &&
  queryHasStatsCommand(esql) &&
  !hasExemplarsSetting(EsqlQuery.fromSrc(esql).ast);

export const getExemplarsQuery = (esql: string): string =>
  `SET ${SettingNames.EXEMPLARS}=true;\n${esql}`;
