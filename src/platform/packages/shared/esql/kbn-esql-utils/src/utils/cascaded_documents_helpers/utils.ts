/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDataViewFieldSubtypeMulti } from '@kbn/es-query';
import { type DataView, type DataViewField } from '@kbn/data-views-plugin/public';
import {
  Builder,
  isColumn,
  isFunctionExpression,
  mutate,
  Walker,
  type EsqlQuery,
} from '@elastic/esql';
import type {
  ESQLAstExpression,
  ESQLFunction,
  ESQLCommand,
  ESQLColumn,
  ESQLLiteral,
} from '@elastic/esql/types';
import { type FieldSummary, inlineCastsMapping, matchesWildcardPattern } from '@kbn/esql-language';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { getFieldDefinitionFromArg, getFieldTerminals, type Terminal } from '../esql_fields_utils';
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

/**
 * ES field types ES|QL reads as another type, so the cast has to target the latter.
 */
const ES_TYPE_TO_ESQL_TYPE: Record<string, string> = {
  float: 'double',
  half_float: 'double',
  scaled_float: 'double',
  short: 'integer',
  byte: 'integer',
  constant_keyword: 'keyword',
  wildcard: 'keyword',
  match_only_text: 'text',
};

/**
 * ES|QL types whose values are plain strings, the values displayed for them are already of the right type.
 */
const ESQL_STRING_TYPES = ['keyword', 'text'];

/**
 * ES|QL types MV_INTERSECTS accepts, other than the string types, that a field can be mapped as.
 * Each is a key of the inline cast mapping, which is what turns the displayed values into the type of the field.
 */
const ESQL_CASTABLE_TYPES = [
  'boolean',
  'date',
  'date_nanos',
  'double',
  'integer',
  'long',
  'unsigned_long',
  'ip',
  'version',
  'geo_point',
  'geo_shape',
  'cartesian_point',
  'cartesian_shape',
];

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
 * Reports whether the column node targets the provided column name, honouring the wildcard patterns
 * KEEP and DROP accept. A quoted column is compared literally, because backticks make an asterisk
 * part of the name rather than a pattern.
 */
const columnNodeTargets = (node: ESQLColumn, columnName: string): boolean => {
  const nodeName = node.parts.join('.');

  // a pattern without an asterisk only matches the name it spells out,
  // so the plain column case needs no separate comparison
  return node.quoted ? nodeName === columnName : matchesWildcardPattern(nodeName, columnName);
};

/**
 * Reports whether a column the command at `fromCommandIndex` produced fails to reach the end of the
 * query, because a later KEEP leaves it out or a later DROP names it.
 */
export function isColumnStrippedFromOutput(
  esqlQuery: EsqlQuery,
  fromCommandIndex: number,
  columnName: string
): boolean {
  const targetColumnName = removeBackticks(columnName);

  // a column the query stripped stays stripped, a later KEEP cannot bring it back,
  // so the first command that removes it settles the question
  return esqlQuery.ast.commands.slice(fromCommandIndex + 1).some((cmd) => {
    if (cmd.name !== 'keep' && cmd.name !== 'drop') {
      return false;
    }

    let targeted = false;

    Walker.walk(cmd, {
      visitColumn: (node) => {
        targeted ||= columnNodeTargets(node, targetColumnName);
      },
    });

    // DROP names the columns it removes, while KEEP names the only columns it lets through
    return cmd.name === 'drop' ? targeted : !targeted;
  });
}

/**
 * Reports whether a command ahead of the one at `beforeCommandIndex` creates or overwrites the column,
 * which makes the type the data view reports for a field of that name the type of a column
 * the query no longer has, e.g. `EVAL bytes = TO_STRING(bytes)` leaves a keyword where the data view says long.
 */
export function isColumnDefinedByQuery(
  esqlQuery: EsqlQuery,
  beforeCommandIndex: number,
  columnName: string
): boolean {
  const targetColumnName = removeBackticks(columnName);

  const { newColumns, renamedColumnsPairs, metadataColumns } = getQuerySummaryFromCommands(
    esqlQuery.ast.commands.slice(0, beforeCommandIndex),
    esqlQuery.src,
    createQuerySummaryContext(esqlQuery.ast, esqlQuery.src)
  );

  const isTarget = (name: string) => removeBackticks(name) === targetColumnName;

  return (
    Array.from(newColumns).some(isTarget) ||
    (metadataColumns ? Array.from(metadataColumns) : []).some(isTarget) ||
    // a rename leaves the column under its new name
    (renamedColumnsPairs ? Array.from(renamedColumnsPairs) : []).some(([renamedTo]) =>
      isTarget(renamedTo)
    )
  );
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

/**
 * Subset of aggregate functions of interest that act as filters, when applied on a grouped dataset.
 */
const AGGREGATE_FILTERING_FUNCTIONS = [
  'values', // see https://www.elastic.co/docs/reference/query-languages/esql/functions-operators/aggregation-functions/values
];

/**
 * Returns true when the aggregate function collects the values held by the group rather than
 * reducing them to a single figure, which means its result can be expressed as a document level
 * predicate, and equally that its displayed values must never be combined arithmetically.
 */
export const isAggregateFilteringFunction = (functionName: string | undefined): boolean =>
  Boolean(functionName) && AGGREGATE_FILTERING_FUNCTIONS.includes(functionName!.toLowerCase());

interface AggregateValueFilterCast {
  /**
   * the type the values need to be cast to for the field to accept them,
   * undefined when the field takes the values as they are
   */
  castType?: string;
}

/**
 * Returns how the values displayed for the provided field are to be expressed in the predicate that
 * filters documents on them, or undefined when no document level predicate can be expressed for the field.
 *
 * MV_INTERSECTS is the predicate for every kind of field, because it holds up for fields storing several
 * values per document, which comparison operators (including IN) do not.
 */
const getAggregateValueFilterCast = (
  fieldName: string,
  dataViewFields: DataView['fields']
): AggregateValueFilterCast | undefined => {
  const dataViewField: DataViewField | undefined = dataViewFields.getByName(fieldName);

  // when we can't resolve the field or it isn't searchable we don't attempt to filter on it
  if (!dataViewField || dataViewField.searchable === false) {
    return undefined;
  }

  // a field the data view reports no ES type for can still be told apart as a string,
  // which needs no cast, any other kind of field has no type to cast the values to
  if (!dataViewField.esTypes?.length) {
    return dataViewField.type === 'string' ? {} : undefined;
  }

  // a field mapped differently across the indices queried has no single type to cast the values to
  if (dataViewField.esTypes.length !== 1) {
    return undefined;
  }

  const [esType] = dataViewField.esTypes;
  const esqlType = ES_TYPE_TO_ESQL_TYPE[esType] ?? esType;

  if (ESQL_STRING_TYPES.includes(esqlType)) {
    return {};
  }

  if (ESQL_CASTABLE_TYPES.includes(esqlType) && Object.hasOwn(inlineCastsMapping, esqlType)) {
    return { castType: esqlType };
  }

  return undefined;
};

const buildAggregateValueLiteral = (value: string | number) => {
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? Builder.expression.literal.integer(value)
      : Builder.expression.literal.decimal(value);
  }

  return Builder.expression.literal.string(value);
};

/**
 * Why the values an aggregate displayed did not become a predicate on the documents behind the row.
 */
export type SkippedAggregateFilterReason =
  /** the row displays more values than the caller allows a single predicate to carry */
  | 'over_cap'
  /** a command ahead of the STATS writes this column, so the type the data view reports is not its type */
  | 'column_defined_by_query'
  /** the field is not searchable, has no type we can cast the values to, or is mapped differently across the indices queried */
  | 'unsupported_field'
  /** the aggregate collects the result of an expression, which has no per document equivalent */
  | 'aggregate_over_expression';

interface BaseSkippedAggregateFilter {
  /**
   * the aggregate as the row displays it, e.g. its alias
   */
  aggregate: string;
  /**
   * how many distinct values the aggregate displayed
   */
  valueCount: number;
}

/**
 * Describes a predicate we could have built for the values an aggregate displays but left out,
 * which means the documents behind the row are not narrowed to those values.
 */
export type SkippedAggregateFilter =
  | (BaseSkippedAggregateFilter & {
      reason: 'over_cap';
      /**
       * the maximum number of values the caller allowed a single predicate to carry
       */
      maxValues: number;
    })
  | (BaseSkippedAggregateFilter & {
      reason: Exclude<SkippedAggregateFilterReason, 'over_cap'>;
    });

/**
 * The values a row displays for one aggregate, as a list without repetition: the values of several
 * result rows are collected into a single cascade node, so the same value can be present more than once.
 */
const distinctDisplayedValues = (displayedValues: NodeAggregatedValues[string]) =>
  Array.from(
    new Set(
      (Array.isArray(displayedValues) ? displayedValues : [displayedValues]).filter(
        (value): value is string | number => value !== undefined && value !== null
      )
    )
  );

export interface ValuesAggregateFilterArgs {
  /**
   * the query the cascade experience is driven from, consulted to tell whether an aggregate still
   * reaches the end of the query
   */
  editorQuery: EsqlQuery;
  /**
   * index of the stats command that declares the aggregates within the query's commands
   */
  operatingStatsCommandIndex: number;
  /**
   * summary of the stats command that declares the aggregates displayed for the cascade row
   */
  statsSummary: StatsCommandSummary;
  /**
   * values displayed for the aggregates of the cascade row that's being operated on
   */
  nodeAggregatedValues: NodeAggregatedValues | undefined;
  dataViewFields: DataView['fields'];
  esqlVariables: ESQLControlVariable[] | undefined;
  /**
   * invoked for every aggregate whose predicate was left out, so the caller can tell the user or track it
   */
  onAggregateFilterSkipped?: (skipped: SkippedAggregateFilter) => void;
  /**
   * The maximum number of aggregate filter values that will be used to constrain the documents fetched for the node
   * if the number of values is greater than this number, the documents of the node stay unconstrained by the aggregate
   */
  maxAggregateFilterValues?: number;
}

/**
 * Builds the document level predicates that constrain the documents fetched for a cascade row
 * considering applied aggregates functions (e.g. VALUES.) that can act as filters.
 */
export const buildValuesAggregateFilterExpressions = ({
  editorQuery,
  operatingStatsCommandIndex,
  statsSummary,
  nodeAggregatedValues,
  dataViewFields,
  esqlVariables,
  onAggregateFilterSkipped,
  maxAggregateFilterValues,
}: ValuesAggregateFilterArgs): ESQLAstExpression[] => {
  if (!nodeAggregatedValues || !Object.keys(nodeAggregatedValues).length) {
    return [];
  }

  return Object.values(statsSummary.aggregates).reduce<ESQLAstExpression[]>(
    (filters, aggregate) => {
      const aggregateDefinition = getFieldDefinitionFromArg(aggregate.arg);

      if (
        !isFunctionExpression(aggregateDefinition) ||
        !isAggregateFilteringFunction(aggregateDefinition.name)
      ) {
        // aggregates like COUNT or AVG have no per document equivalent we could filter on
        return filters;
      }

      if (isColumnStrippedFromOutput(editorQuery, operatingStatsCommandIndex, aggregate.field)) {
        // the query projects this aggregate away, so the row never displayed it. Its absence says
        // nothing about the documents behind the row, which is the opposite of what an aggregate
        // the query kept says when it holds no value, so these documents stay unconstrained.
        return filters;
      }

      const displayedValues = nodeAggregatedValues[removeBackticks(aggregate.field)];
      const aggregateValues = distinctDisplayedValues(displayedValues);

      /**
       * Reports that the documents behind the row are not narrowed to the values this aggregate
       * displayed. A row displaying no value for it is narrowing nothing to begin with, so it is silent.
       */
      const reportSkipped = (
        details:
          | { reason: 'over_cap'; maxValues: number }
          | { reason: Exclude<SkippedAggregateFilterReason, 'over_cap'> }
      ) => {
        if (aggregateValues.length) {
          onAggregateFilterSkipped?.({
            ...details,
            aggregate: removeBackticks(aggregate.field),
            valueCount: aggregateValues.length,
          });
        }
      };

      const [valuesArgument] = aggregateDefinition.args;

      if (!isColumn(valuesArgument)) {
        // we only support field values passed as arguments to the aggregate function,
        // filtering on the result of an expression would require evaluating the expression per document
        reportSkipped({ reason: 'aggregate_over_expression' });
        return filters;
      }

      let aggregatedColumnName = valuesArgument.name;

      const aggregatedColumnNameParamValue = getFieldParamDefinition(
        aggregatedColumnName,
        getFieldTerminals(aggregate.arg),
        esqlVariables
      );

      if (typeof aggregatedColumnNameParamValue === 'string') {
        aggregatedColumnName = aggregatedColumnNameParamValue;
      }

      aggregatedColumnName = removeBackticks(aggregatedColumnName);

      if (!aggregateValues.length) {
        // A row that displays no value at all for an aggregate is only telling us something when
        // it held null, which is how the aggregate functions we filter on report a group whose
        // documents all lack the field. That group is still expressible as a predicate. An
        // aggregate missing from the row tells us nothing, so its documents stay unconstrained.
        if (displayedValues === null) {
          filters.push(
            Builder.expression.func.postfix('IS NULL', [
              Builder.identifier({ name: aggregatedColumnName }),
            ])
          );
        }

        return filters;
      }

      if (isColumnDefinedByQuery(editorQuery, operatingStatsCommandIndex, aggregatedColumnName)) {
        // the dataview object we have only defines the fields of the index,
        // given that we are unable to resolve this field type, hence we opt to not filter on the field.
        reportSkipped({ reason: 'column_defined_by_query' });
        return filters;
      }

      const valueFilterCast = getAggregateValueFilterCast(aggregatedColumnName, dataViewFields);

      if (!valueFilterCast) {
        reportSkipped({ reason: 'unsupported_field' });
        return filters;
      }

      if (
        maxAggregateFilterValues !== undefined &&
        aggregateValues.length > maxAggregateFilterValues
      ) {
        reportSkipped({ reason: 'over_cap', maxValues: maxAggregateFilterValues });
        return filters;
      }

      // the row displays every value the aggregate holds, a document only needs to share one of them,
      // which is what MV_INTERSECTS tells, and the cast applies to the list as a whole
      const displayedValuesList = Builder.expression.list.literal({
        values: aggregateValues.map(buildAggregateValueLiteral),
      });

      filters.push(
        Builder.expression.func.call('mv_intersects', [
          Builder.expression.column({
            args: [Builder.identifier({ name: aggregatedColumnName })],
          }),
          valueFilterCast.castType
            ? Builder.expression.inlineCast({
                value: displayedValuesList,
                castType: valueFilterCast.castType,
              })
            : displayedValuesList,
        ])
      );

      return filters;
    },
    []
  );
};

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
