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
import {
  getCategorizeDocumentSource,
  getCategorizeMatchFieldName,
  getESQLStatsQueryMeta,
  getQuerySummary,
  resolveSourceField,
} from '@kbn/esql-utils';
import { isEqual } from 'lodash';
import memoizeOne from 'memoize-one';
import type { HistogramComparisonContext } from '../../../types';

type ComparisonFields = Pick<
  HistogramComparisonContext,
  'esqlVariables' | 'timeFieldName' | 'dataView'
>;

interface CategorizeQueryAnalysis {
  patternColumn: string;
  /** The field `MATCH` searches. The caller checks its type on every call. */
  matchField: string;
}

/**
 * Parses a categorize query once per query, variables, and time field.
 * The data view stays out of the key: the chart omits it while the grid passes it.
 */
const analyzeCategorizeQuery = memoizeOne(
  (
    esql: string,
    esqlVariables: HistogramComparisonContext['esqlVariables'],
    timeFieldName: string | undefined
  ): CategorizeQueryAnalysis | undefined => {
    const { groupByFields } = getESQLStatsQueryMeta(esql);
    if (groupByFields.length !== 1 || groupByFields[0].type !== 'categorize') {
      return undefined;
    }

    const source = getCategorizeDocumentSource(esql, timeFieldName);
    if (!source) {
      return undefined;
    }
    const { ast } = EsqlQuery.fromSrc(esql);
    const statsIndex = ast.commands.findIndex(({ name }) => name === 'stats');
    // A rename after the last filter is absent from the histogram source, so its buckets would not match.
    if (
      timeFieldName &&
      ast.commands
        .slice(0, statsIndex)
        .some(
          (command) =>
            command.name === 'rename' &&
            Walker.matchAll([command], { type: 'column', name: timeFieldName }).length > 0
        )
    ) {
      return undefined;
    }
    const statsCommand = ast.commands[statsIndex];
    // Metadata only includes visible groups. A dropped grouping still splits the original rows.
    const singleGroup = statsCommand.args.some(
      (arg) =>
        !Array.isArray(arg) && isOptionNode(arg) && arg.name === 'by' && arg.args.length === 1
    );
    const filteredAggregate = statsCommand.args.some(
      (arg) => isFunctionExpression(arg) && arg.name === 'where'
    );
    if (!singleGroup || filteredAggregate) {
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

    const original = resolveSourceField(field, source.summary, source.renames);
    if (!original.isSourceFieldFilterable) {
      return undefined;
    }

    // MATCH drops `.keyword`, then follows the same renames as the original field.
    const matchField = resolveSourceField(
      getCategorizeMatchFieldName(field),
      source.summary,
      source.renames
    ).sourceField;
    // A rename can end in `.keyword` without being a multi-field, so MATCH would search another field.
    if (matchField !== getCategorizeMatchFieldName(original.sourceField)) {
      return undefined;
    }

    const patternColumn = groupByFields[0].field;
    const postStatsCommands = ast.commands.slice(statsIndex + 1);
    if (postStatsCommands.length === 0) {
      return { patternColumn, matchField };
    }

    // Compare counts the displayed value, so replacing the pattern would count the wrong text.
    const suffix = BasicPrettyPrinter.print({
      ...ast,
      commands: [ast.commands[0], ...postStatsCommands],
    });
    return getQuerySummary(suffix).newColumns.has(patternColumn)
      ? undefined
      : { patternColumn, matchField };
  },
  isEqual
);

/** Returns the pattern output column when the document query can recount the selected group. */
export const getComparableCategorizeColumn = (
  esql: string | undefined,
  { esqlVariables, timeFieldName, dataView }: ComparisonFields = {}
): string | undefined => {
  if (!esql) {
    return undefined;
  }
  const analysis = analyzeCategorizeQuery(esql, esqlVariables, timeFieldName);
  if (!analysis || dataView?.getFieldByName(analysis.matchField)?.esTypes?.includes('keyword')) {
    return undefined;
  }
  return analysis.patternColumn;
};
