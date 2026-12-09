/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  BasicPrettyPrinter,
  Builder,
  EsqlQuery,
  isColumn,
  isFunctionExpression,
  synth,
} from '@elastic/esql';
import type { AggregateQuery } from '@kbn/es-query';
import { getFieldDefinitionFromArg } from '../esql_fields_utils';
import { convertTimeseriesCommandNodeToFrom } from '../query_parsing_helpers';
import { getStatsCommandToOperateOn } from './utils';

interface CategorizeBucketCountQueryParams {
  query: AggregateQuery;
  patternValue: string;
  timeField: string;
  timeColumn: string;
  interval: string;
}

/** Replays an unsampled CATEGORIZE grouping to count one pattern in the histogram's buckets. */
export const constructCategorizeBucketCountQuery = ({
  query,
  patternValue,
  timeField,
  timeColumn,
  interval,
}: CategorizeBucketCountQueryParams): AggregateQuery | undefined => {
  const duration = /^([1-9]\d*) ([a-z]+)$/i.exec(interval);
  if (!duration || timeColumn === 'count') {
    return undefined;
  }

  const source = EsqlQuery.fromSrc(query.esql);
  const stats = getStatsCommandToOperateOn(source);
  if (!stats) {
    return undefined;
  }

  const { commands } = source.ast;
  const inputCommands = commands.slice(0, commands.indexOf(stats.command));
  if (inputCommands.some(({ name }) => name === 'stats' || name === 'sample')) {
    return undefined;
  }

  const groupings = Object.values(stats.grouping);
  if (groupings.length !== 1) {
    return undefined;
  }
  const [{ field: patternColumn, arg }] = groupings;
  const categorize = getFieldDefinitionFromArg(arg);
  if (
    patternColumn === 'count' ||
    patternColumn === timeColumn ||
    !isFunctionExpression(categorize) ||
    categorize.name !== 'categorize' ||
    !isColumn(categorize.args[0])
  ) {
    return undefined;
  }

  const [, quantity, unit] = duration;
  const patternIdentifier = Builder.identifier({ name: patternColumn });
  const timeIdentifier = Builder.identifier({ name: timeColumn });
  const timeBucket = Builder.expression.func.call('bucket', [
    Builder.identifier({ name: timeField }),
    Builder.expression.literal.timespan(Number(quantity), unit),
  ]);
  const patternLiteral = Builder.expression.literal.string(patternValue);

  const esql = BasicPrettyPrinter.print({
    ...source.ast,
    commands: [
      ...inputCommands.map(convertTimeseriesCommandNodeToFrom),
      // Give even an unnamed grouping a stable name to use in the filter.
      synth.cmd`STATS count = COUNT(*) BY ${patternIdentifier} = ${categorize}, ${timeIdentifier} = ${timeBucket}`,
      synth.cmd`WHERE ${patternIdentifier} == ${patternLiteral}`,
    ],
  });
  return EsqlQuery.fromSrc(esql).errors.length === 0 ? { esql } : undefined;
};
