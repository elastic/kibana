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
  EsqlQuery,
  isColumn,
  isFunctionExpression,
  isOptionNode,
  isParamLiteral,
  Walker,
} from '@elastic/esql';
import { esqlCommandRegistry } from '@kbn/esql-language';
import {
  buildRenameSourceFieldMap,
  getESQLStatsQueryMeta,
  getQuerySummary,
  resolveSourceField,
} from '@kbn/esql-utils';
import type { HistogramComparisonContext } from '../../../types';

type ComparisonFields = Pick<HistogramComparisonContext, 'esqlVariables' | 'timeFieldName'>;

const canReplayForDocumentRecount = (commands: ReadonlyArray<{ name: string }>): boolean =>
  commands.every(({ name }, index) => {
    const metadata = esqlCommandRegistry.getCommandByName(name)?.metadata;
    if (index === 0 && metadata?.type === 'source') {
      return true;
    }
    // The cascade document query removes only a SAMPLE immediately before STATS.
    return (
      metadata?.supportsDocumentRecount || (name === 'sample' && index === commands.length - 1)
    );
  });

/** Returns the pattern output column when the document query can recount the selected group. */
export const getComparableCategorizeColumn = (
  esql: string | undefined,
  { esqlVariables, timeFieldName }: ComparisonFields = {}
): string | undefined => {
  if (!esql) {
    return undefined;
  }
  const { groupByFields } = getESQLStatsQueryMeta(esql);
  if (groupByFields.length !== 1 || groupByFields[0].type !== 'categorize') {
    return undefined;
  }

  const { ast } = EsqlQuery.fromSrc(esql);
  const statsCommands = ast.commands.filter(({ name }) => name === 'stats');
  // Recounting is only defined for a single aggregation over the source documents.
  if (statsCommands.length !== 1) {
    return undefined;
  }
  const [statsCommand] = statsCommands;
  // Metadata only includes visible groups. A dropped grouping still splits the original rows.
  const singleGroup = statsCommand.args.some(
    (arg) => !Array.isArray(arg) && isOptionNode(arg) && arg.name === 'by' && arg.args.length === 1
  );
  const filteredAggregate = statsCommand.args.some(
    (arg) => isFunctionExpression(arg) && arg.name === 'where'
  );
  if (!singleGroup || filteredAggregate) {
    return undefined;
  }

  const statsIndex = ast.commands.indexOf(statsCommand);
  const preStatsCommands = ast.commands.slice(0, statsIndex);
  if (!canReplayForDocumentRecount(preStatsCommands)) {
    return undefined;
  }

  const [categorize] = Walker.matchAll([statsCommand], { type: 'function', name: 'categorize' });
  if (!categorize || !isFunctionExpression(categorize)) {
    return undefined;
  }
  const [column] = categorize.args;
  if (!isColumn(column)) {
    return undefined;
  }
  const [identifier] = column.args;
  const field = isParamLiteral(identifier)
    ? esqlVariables?.find(({ key }) => key === identifier.value)?.value
    : column.name;
  if (typeof field !== 'string' || !field) {
    return undefined;
  }

  const prefix = BasicPrettyPrinter.print({ ...ast, commands: preStatsCommands });
  const summary = getQuerySummary(prefix);
  const renames = buildRenameSourceFieldMap(prefix);
  // The pattern field may be an alias, but both fields must still resolve to source documents.
  if (!resolveSourceField(field, summary, renames).isSourceFieldFilterable) {
    return undefined;
  }
  if (timeFieldName) {
    const time = resolveSourceField(timeFieldName, summary, renames);
    // Histogram bucketing must continue to use the original time field, not an alias.
    if (!time.isSourceFieldFilterable || time.sourceField !== timeFieldName) {
      return undefined;
    }
  }

  const patternColumn = groupByFields[0].field;
  const postStatsCommands = ast.commands.slice(statsIndex + 1);
  if (postStatsCommands.length === 0) {
    return patternColumn;
  }

  // Compare counts the displayed value, so replacing the pattern would count the wrong text.
  const suffix = BasicPrettyPrinter.print({
    ...ast,
    commands: [preStatsCommands[0], ...postStatsCommands],
  });
  return getQuerySummary(suffix).newColumns.has(patternColumn) ? undefined : patternColumn;
};
