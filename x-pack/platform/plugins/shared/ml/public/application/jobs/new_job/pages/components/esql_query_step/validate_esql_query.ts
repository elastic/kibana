/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, type ESQLAstItem, type ESQLCommand } from '@elastic/esql';
import { getStatsColumns, isNode, type AstNode } from './esql_stats_columns';

/** A problem that stops an ES|QL query from being used by an anomaly detection job. */
export interface EsqlQueryProblem {
  /**
   * - `unnamedColumn`: an expression that creates a column without a name, e.g. `STATS COUNT(*)`.
   * - `unsupportedStatsColumn`: a STATS column that is not a single supported aggregation.
   * - `changedAfterStats`: an EVAL or RENAME command after the last STATS.
   * - `renamedTimeColumn`: a date column that does not keep the name of a source date field, so
   *   cannot be the job's time field, e.g. `t = BUCKET(@timestamp, 1 hour)`.
   * - `noTimeColumn`: the query returns no date column, so the job has no time field.
   */
  readonly type:
    | 'unnamedColumn'
    | 'unsupportedStatsColumn'
    | 'changedAfterStats'
    | 'renamedTimeColumn'
    | 'noTimeColumn';
  /** The query text of the expression or command, e.g. `COUNT(*)`. */
  readonly expression: string;
  /** A corrected expression, e.g. `@timestamp = BUCKET(@timestamp, 1 hour)`. */
  readonly example?: string;
  /** Errors stop the query from being used. Warnings let the advanced wizard use it. */
  readonly severity: 'error' | 'warning';
}

export interface ValidateEsqlQueryOptions {
  /**
   * The advanced wizard can use columns the basic wizard cannot, so their problems are warnings.
   * Unnamed columns are always errors, as a job refers to columns by name.
   */
  readonly isAdvanced?: boolean;
}

// Commands whose expressions each create an output column
const COLUMN_COMMANDS: readonly string[] = ['stats', 'inline stats', 'inlinestats', 'eval'];

// `expr WHERE condition` in STATS wraps the expression, so look at the expression it filters
const unwrapWhere = (node: AstNode): ESQLAstItem | undefined =>
  node.type === 'function' && node.name === 'where' ? node.args[0] : node;

// An expression creates an unnamed column unless it is an assignment (`name = expr`) or a column
const isUnnamed = (item: ESQLAstItem): item is AstNode => {
  if (!isNode(item)) {
    return false;
  }
  const expression = unwrapWhere(item);
  if (!isNode(expression)) {
    return false;
  }
  const isAssignment = expression.type === 'function' && expression.name === '=';
  return !isAssignment && expression.type !== 'column';
};

// Functions that floor a date field, whose column must keep the field's name to be the time field
const TIME_FUNCTIONS: readonly string[] = ['bucket', 'date_trunc'];

// TBUCKET buckets the @timestamp field without naming it
const TBUCKET_FIELD = '@timestamp';

// The field a time function reads, e.g. `@timestamp` in `BUCKET(@timestamp, 1 hour)`
const getTimeFunctionField = (query: string, node: AstNode | ESQLCommand): string | undefined => {
  if (node.type !== 'function') {
    return undefined;
  }
  const name = node.name.toLowerCase();
  if (name === 'tbucket') {
    return TBUCKET_FIELD;
  }
  if (!TIME_FUNCTIONS.includes(name)) {
    return undefined;
  }
  const column = node.args
    .flat()
    .find((arg): arg is AstNode => isNode(arg) && arg.type === 'column');
  return column === undefined
    ? undefined
    : query.slice(column.location.min, column.location.max + 1);
};

const getColumnExpressions = ({ args }: ESQLCommand): ESQLAstItem[] =>
  args.flatMap((arg) =>
    isNode(arg) && arg.type === 'option' ? (arg.name === 'by' ? arg.args : []) : [arg]
  );

/**
 * Checks that an ES|QL query can be used by an anomaly detection job:
 * - each output column must have a name the job can refer to, so expressions like
 *   `STATS COUNT(*)` or `BY BUCKET(@timestamp, 1 hour)` are rejected;
 * - each column of the last STATS must be COUNT(*) or a single AVG, MAX, MEDIAN, MIN or SUM,
 *   so the wizard can offer the matching ML functions;
 * - no EVAL or RENAME may follow the last STATS.
 * Queries with syntax errors return no problems, as the editor already reports them.
 */
export const validateEsqlQuery = (
  query: string,
  { isAdvanced = false }: ValidateEsqlQueryOptions = {}
): EsqlQueryProblem[] => {
  try {
    const { root, errors } = Parser.parse(query);
    if (errors.length > 0) {
      return [];
    }
    const toProblem =
      (type: EsqlQueryProblem['type']) =>
      (node: AstNode | ESQLCommand): EsqlQueryProblem => {
        const expression = query.slice(node.location.min, node.location.max + 1);
        const timeField = type === 'unnamedColumn' ? getTimeFunctionField(query, node) : undefined;
        return {
          type,
          expression,
          ...(timeField === undefined ? {} : { example: `${timeField} = ${expression}` }),
          severity: type === 'unnamedColumn' || isAdvanced === false ? 'error' : 'warning',
        };
      };

    const unnamed = root.commands
      .filter(({ name }) => COLUMN_COMMANDS.includes(name.toLowerCase()))
      .flatMap(getColumnExpressions)
      .filter(isUnnamed);
    const { unsupported, changedAfterStats } = getStatsColumns(root);

    return [
      ...unnamed.map(toProblem('unnamedColumn')),
      ...unsupported
        .filter((node) => !unnamed.includes(node))
        .map(toProblem('unsupportedStatsColumn')),
      ...changedAfterStats.map(toProblem('changedAfterStats')),
    ];
  } catch {
    return [];
  }
};

// The source date field a time expression reads, e.g. `@timestamp` in `BUCKET(@timestamp, 1 hour)`
const getSourceDateField = (
  query: string,
  expression: AstNode,
  sourceDateFields: ReadonlySet<string>
): string | undefined => {
  if (expression.type !== 'function') {
    return undefined;
  }
  if (expression.name.toLowerCase() === 'tbucket') {
    return sourceDateFields.has(TBUCKET_FIELD) ? TBUCKET_FIELD : undefined;
  }
  const column = expression.args
    .flat()
    .find(
      (arg): arg is AstNode =>
        isNode(arg) && arg.type === 'column' && sourceDateFields.has(arg.name)
    );
  return column === undefined
    ? undefined
    : query.slice(column.location.min, column.location.max + 1);
};

// Suggests a time grouping on the source's @timestamp field, or its first date field
const getNoTimeColumnProblem = (sourceDateFields: readonly string[]): EsqlQueryProblem => {
  const field = sourceDateFields.includes(TBUCKET_FIELD) ? TBUCKET_FIELD : sourceDateFields[0];
  return {
    type: 'noTimeColumn',
    expression: '',
    example: field === undefined ? undefined : `${field} = BUCKET(${field}, 1 hour)`,
    severity: 'error',
  };
};

/**
 * Explains why the query has no column that can be the job's time field. Elasticsearch filters the
 * source on the job's time field and reads the output column of the same name, so a date column
 * named differently from its source field, e.g. `t = BUCKET(@timestamp, 1 hour)`, returns no data.
 * Where the column is a STATS grouping, the problem suggests the grouping named after its field.
 * A query with no date column at all gets a single problem suggesting a time grouping.
 */
export const getTimeColumnProblems = (
  query: string,
  renamedTimeColumns: readonly string[],
  sourceDateFields: readonly string[]
): EsqlQueryProblem[] => {
  if (renamedTimeColumns.length === 0) {
    return [getNoTimeColumnProblem(sourceDateFields)];
  }
  let groupExpressions: Readonly<Record<string, AstNode>> = {};
  try {
    const { root, errors } = Parser.parse(query);
    if (errors.length === 0) {
      groupExpressions = getStatsColumns(root).groupExpressions;
    }
  } catch {
    // without the groupings, the problems name the columns only
  }
  const sourceDateFieldSet = new Set(sourceDateFields);
  return renamedTimeColumns.map((column): EsqlQueryProblem => {
    const expression = groupExpressions[column];
    if (expression === undefined) {
      return { type: 'renamedTimeColumn', expression: column, severity: 'error' };
    }
    const expressionText = query.slice(expression.location.min, expression.location.max + 1);
    const field = getSourceDateField(query, expression, sourceDateFieldSet);
    return {
      type: 'renamedTimeColumn',
      expression: `${column} = ${expressionText}`,
      example: field === undefined ? undefined : `${field} = ${expressionText}`,
      severity: 'error',
    };
  });
};
