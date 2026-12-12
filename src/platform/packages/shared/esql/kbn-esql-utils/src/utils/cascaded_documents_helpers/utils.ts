/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDataViewFieldSubtypeMulti } from '@kbn/es-query';
import { type DataView } from '@kbn/data-views-plugin/public';
import { Builder, isFunctionExpression, mutate, Walker, type EsqlQuery } from '@elastic/esql';
import type {
  ESQLAstExpression,
  ESQLFunction,
  ESQLCommand,
  ESQLLiteral,
} from '@elastic/esql/types';
import { type FieldSummary, matchesWildcardPattern } from '@kbn/esql-language';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { getFieldDefinitionFromArg, type Terminal } from '../esql_fields_utils';
import {
  createQuerySummaryContext,
  getQuerySummaryFromCommands,
  getQuerySummaryPerCommandType,
  getSummaryPerCommand,
} from '../get_query_summary';
import { PARAM_TYPES_NO_NEED_IMPLICIT_STRING_CASTING } from '../append_to_query/utils';

// list of stats functions we support for grouping in the cascade experience
export const SUPPORTED_STATS_COMMAND_OPTION_FUNCTIONS = ['categorize' as const];

export type SupportedStatsFunction = (typeof SUPPORTED_STATS_COMMAND_OPTION_FUNCTIONS)[number];

export const isSupportedStatsFunction = (fnName: string): fnName is SupportedStatsFunction =>
  SUPPORTED_STATS_COMMAND_OPTION_FUNCTIONS.includes(fnName as SupportedStatsFunction);

export type SupportedFieldTypes = Exclude<
  keyof typeof Builder.expression.literal,
  'nil' | 'numeric' | 'timespan'
>;

export type FieldValue<T extends SupportedFieldTypes> =
  | Parameters<(typeof Builder.expression.literal)[T]>[0]
  | unknown;

export interface StatsCommandSummary {
  command: ESQLCommand;
  aggregates: Record<string, FieldSummary>;
  grouping: Record<string, FieldSummary>;
}

export const isCategorizeFunctionWithFunctionArgument = (functionDefinition: ESQLFunction) => {
  return (
    functionDefinition.name === 'categorize' &&
    functionDefinition.args.length === 1 &&
    isFunctionExpression(functionDefinition.args[0])
  );
};

// helper for removing backticks from field names of function names
export const removeBackticks = (str: string) => str.replace(/`/g, '');

/**
 * constrains the field value type to be one of the supported field value types, else we process as a string literal when building the expression
 */
export const isSupportedFieldType = (fieldType: unknown): fieldType is SupportedFieldTypes => {
  return (
    PARAM_TYPES_NO_NEED_IMPLICIT_STRING_CASTING.includes(fieldType as SupportedFieldTypes) &&
    Object.keys(Builder.expression.literal).includes(fieldType as SupportedFieldTypes)
  );
};

/**
 * Computes whether the field requires a match phrase predicate for the filtering where command
 */
export const requiresMatchPhrase = (fieldName: string, dataViewFields: DataView['fields']) => {
  let dataViewField = dataViewFields.getByName(fieldName);

  const multiSubtype = dataViewField && getDataViewFieldSubtypeMulti(dataViewField);

  if (multiSubtype) {
    // if the field is a subtype, we want to use the parent field to determine wether to use the match phrase
    dataViewField = dataViewFields.getByName(multiSubtype.multi.parent);
  }

  return (
    !dataViewField?.aggregatable &&
    (dataViewField?.esTypes?.includes('text') || dataViewField?.esTypes?.includes('keyword'))
  );
};

/**
 * Returns the stats command to operate on, we operate on the last stats command in the query
 */
export function getStatsCommandToOperateOn(esqlQuery: EsqlQuery) {
  if (esqlQuery.errors.length) {
    return null;
  }

  const statsCommands = Array.from(mutate.commands.stats.list(esqlQuery.ast));

  if (statsCommands.length === 0) {
    return null;
  }

  // accounting for the possibility of multiple stats commands in the query,
  // we always want to operate on the last stats command
  const lastStatsCommandIndex = statsCommands.length - 1;

  const summarizedStatsCommand = getStatsCommandAtIndexSummary(esqlQuery, lastStatsCommandIndex);
  if (!summarizedStatsCommand) {
    return null;
  }

  return Object.assign(summarizedStatsCommand, { index: lastStatsCommandIndex });
}

/**
 * Returns the data source command from the esql query, supports both the FROM and TS commands
 */
export function getESQLQueryDataSourceCommand(
  esqlQuery: EsqlQuery
): ESQLCommand<'from' | 'ts'> | undefined {
  return mutate.generic.commands.find(
    esqlQuery.ast,
    (cmd) => cmd.name === 'from' || cmd.name === 'ts'
  ) as ESQLCommand<'from' | 'ts'> | undefined;
}

/**
 * Returns runtime fields that are created within the query by the STATS command in the query
 */
export function getStatsCommandRuntimeFields(esqlQuery: EsqlQuery) {
  const querySummary = getQuerySummaryPerCommandType(esqlQuery.print(), 'stats');
  return querySummary.map((command) => command.newColumns);
}

/**
 * Walks KEEP and DROP commands after `fromCommandIndex` once and returns a predicate
 * reporting whether a column name is stripped before the end of the query.
 * Quoted columns are matched literally, because backticks make an asterisk part of the name
 * rather than a wildcard pattern.
 */
export function createStrippedColumnChecker(
  esqlQuery: EsqlQuery,
  fromCommandIndex: number
): (columnName: string) => boolean {
  const projections: Array<{
    kind: 'keep' | 'drop';
    exactNames: Set<string>;
    wildcardPatterns: string[];
  }> = [];

  for (const cmd of esqlQuery.ast.commands.slice(fromCommandIndex + 1)) {
    if (cmd.name !== 'keep' && cmd.name !== 'drop') {
      continue;
    }

    const exactNames = new Set<string>();
    const wildcardPatterns: string[] = [];

    Walker.walk(cmd, {
      visitColumn: (node) => {
        const nodeName = node.parts.join('.');
        if (!node.quoted && nodeName.includes('*')) {
          wildcardPatterns.push(nodeName);
        } else {
          exactNames.add(nodeName);
        }
      },
    });

    projections.push({ kind: cmd.name, exactNames, wildcardPatterns });
  }

  if (projections.length === 0) {
    return () => false;
  }

  return (columnName: string): boolean => {
    const targetColumnName = removeBackticks(columnName);

    // a column the query stripped stays stripped, a later KEEP cannot bring it back,
    // so the first command that removes it settles the question
    return projections.some(({ kind, exactNames, wildcardPatterns }) => {
      const targeted =
        exactNames.has(targetColumnName) ||
        wildcardPatterns.some((pattern) => matchesWildcardPattern(pattern, targetColumnName));

      // DROP names the columns it removes, while KEEP names the only columns it lets through
      return kind === 'drop' ? targeted : !targeted;
    });
  };
}

/**
 * Reports whether a column the command at `fromCommandIndex` produced fails to reach the end of the
 * query, because a later KEEP leaves it out or a later DROP names it.
 */
export function isColumnStrippedFromOutput(
  esqlQuery: EsqlQuery,
  fromCommandIndex: number,
  columnName: string
): boolean {
  return createStrippedColumnChecker(esqlQuery, fromCommandIndex)(columnName);
}

/**
 * Returns the set of normalized (backtick-stripped) column names created or overwritten by
 * commands ahead of `beforeCommandIndex`, which makes the type the data view reports for a field
 * of that name the type of a column the query no longer has, e.g. `EVAL bytes = TO_STRING(bytes)`
 * leaves a keyword where the data view says long.
 */
export function getColumnsDefinedByQuery(
  esqlQuery: EsqlQuery,
  beforeCommandIndex: number
): ReadonlySet<string> {
  const { newColumns, renamedColumnsPairs, metadataColumns } = getQuerySummaryFromCommands(
    esqlQuery.ast.commands.slice(0, beforeCommandIndex),
    esqlQuery.src,
    createQuerySummaryContext(esqlQuery.ast, esqlQuery.src)
  );

  const definedColumns = new Set<string>();

  newColumns.forEach((name) => definedColumns.add(removeBackticks(name)));
  metadataColumns?.forEach((name) => definedColumns.add(removeBackticks(name)));
  // a rename leaves the column under its new name
  renamedColumnsPairs?.forEach(([renamedTo]) => definedColumns.add(removeBackticks(renamedTo)));

  return definedColumns;
}

/**
 * Returns the summary of the stats command at the given command index in the esql query
 */
export function getStatsCommandAtIndexSummary(esqlQuery: EsqlQuery, commandIndex: number) {
  const declarationCommand = mutate.commands.stats.byIndex(esqlQuery.ast, commandIndex);

  if (!declarationCommand) {
    return null;
  }

  const summarizedStatsCommand = getSummaryPerCommand(
    esqlQuery.src,
    declarationCommand,
    createQuerySummaryContext(esqlQuery.ast, esqlQuery.src)
  );

  // Transform to map format for easy access
  const groupingsMap = Array.from(summarizedStatsCommand.grouping ?? []).reduce(
    (acc, grouping) => {
      acc[grouping.field] = grouping;
      return acc;
    },
    {} as Record<string, FieldSummary>
  );

  const aggregatesMap = Array.from(summarizedStatsCommand.aggregates ?? []).reduce(
    (acc, aggregate) => {
      acc[aggregate.field] = aggregate;
      return acc;
    },
    {} as Record<string, FieldSummary>
  );

  return {
    command: declarationCommand,
    grouping: groupingsMap,
    aggregates: aggregatesMap,
  };
}

/**
 * Returns the literal value for a given field name from the currently configured esql variables,
 * or undefined when the corresponding field variable is not found in the currently configured esql variables.
 */
export function getFieldParamDefinition(
  fieldName: string,
  fieldTerminals: Array<Terminal>,
  esqlVariables: ESQLControlVariable[] | undefined
) {
  const fieldParamDef = fieldTerminals.find(
    (arg) => arg.text === fieldName && arg.type === 'literal' && arg.literalType === 'param'
  ) as ESQLLiteral | undefined;

  if (fieldParamDef) {
    const controlVariable = esqlVariables?.find((variable) => variable.key === fieldParamDef.value);

    if (!controlVariable) {
      throw new Error(`The control variable for the "${fieldName}" column was not found`);
    }

    return controlVariable.value;
  }
}

export function getStatsGroupFieldType<
  T extends FieldSummary | undefined,
  R = T extends FieldSummary ? string : undefined,
>(groupByFields: T): R {
  if (!groupByFields) {
    return undefined as R;
  }
  const definition = getFieldDefinitionFromArg(groupByFields.arg);
  return (definition.type === 'function' ? definition.name : definition.type) as R;
}

/**
 * Values displayed for the aggregates of the cascade row that's being operated on,
 * keyed by the aggregate identifier as it is displayed in the UI.
 */
export type NodeAggregatedValues = Record<
  string,
  number | Array<string | number> | null | undefined
>;

export const combineFilterExpressionsWithAnd = (expressions: ESQLAstExpression[]) =>
  expressions.reduce((left, right) => Builder.expression.func.binary('and', [left, right]));

export const isTimeseriesSourceQuery = (esqlQuery: EsqlQuery) =>
  getESQLQueryDataSourceCommand(esqlQuery)?.name === 'ts';

export const hasForkCommand = (esqlQuery: EsqlQuery): boolean => {
  let containsFork = false;

  Walker.walk(esqlQuery.ast, {
    visitCommand: (cmd) => {
      containsFork ||= cmd.name === 'fork';
    },
  });

  return containsFork;
};

/**
 * Returns true when a TS (timeseries) query declares a shape whose cascade rows cannot be
 * resolved back to documents.
 */
export const isUnsupportedTimeseriesCascadeQuery = (esqlQuery: EsqlQuery): boolean =>
  isTimeseriesSourceQuery(esqlQuery) &&
  esqlQuery.ast.commands.filter((cmd) => cmd.name === 'stats').length > 1;

export const constructMatchPhraseExpression = (fieldName: string, value: string) => {
  return Builder.expression.func.call('match_phrase', [
    Builder.identifier({ name: removeBackticks(fieldName) }),
    Builder.expression.literal.string(value),
  ]);
};
