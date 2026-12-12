/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Builder, isColumn, isFunctionExpression, type EsqlQuery } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/public';
import { inlineCastsMapping } from '@kbn/esql-language';
import { getFieldDefinitionFromArg, getFieldTerminals } from '../esql_fields_utils';
import {
  createStrippedColumnChecker,
  getColumnsDefinedByQuery,
  getFieldParamDefinition,
  removeBackticks,
  type NodeAggregatedValues,
  type StatsCommandSummary,
} from './utils';

/**
 * Subset of aggregate functions of interest we are opting to support, these functions act as filters when applied on a grouped dataset.
 */
const SUPPORTED_AGGREGATE_FILTERING_FUNCTIONS = [
  'values', // see https://www.elastic.co/docs/reference/query-languages/esql/functions-operators/aggregation-functions/values
];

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

/**
 * Returns true when the aggregate function collects the values held by the group rather than
 * reducing them to a single figure, which means its result can be expressed as a document level
 * predicate, and equally that its displayed values must never be combined arithmetically.
 */
export const isAggregateFilteringFunction = (functionName: string | undefined): boolean =>
  Boolean(functionName) &&
  SUPPORTED_AGGREGATE_FILTERING_FUNCTIONS.includes(functionName!.toLowerCase());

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
 * Builds the document level predicates that constrain the documents fetched for a cascade row
 * considering applied aggregates functions (e.g. VALUES.) that can act as filters.
 */
export const buildAggregateFilterExpressions = ({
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

  const filteringAggregates = Object.values(statsSummary.aggregates).flatMap((aggregate) => {
    const aggregateDefinition = getFieldDefinitionFromArg(aggregate.arg);

    if (
      !isFunctionExpression(aggregateDefinition) ||
      !isAggregateFilteringFunction(aggregateDefinition.name)
    ) {
      // aggregates like COUNT or AVG have no per document equivalent we could filter on
      return [];
    }

    return [{ aggregate, aggregateDefinition }];
  });

  if (filteringAggregates.length === 0) {
    return [];
  }

  const isStrippedFromOutput = createStrippedColumnChecker(editorQuery, operatingStatsCommandIndex);
  const columnsDefinedByQuery = getColumnsDefinedByQuery(editorQuery, operatingStatsCommandIndex);

  return filteringAggregates.reduce<ESQLAstExpression[]>(
    (filters, { aggregate, aggregateDefinition }) => {
      if (isStrippedFromOutput(aggregate.field)) {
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

      if (columnsDefinedByQuery.has(aggregatedColumnName)) {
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
