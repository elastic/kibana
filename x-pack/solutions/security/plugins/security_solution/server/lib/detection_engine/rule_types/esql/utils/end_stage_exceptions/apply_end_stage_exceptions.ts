/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';

import type { IRuleExecutionLogForExecutors } from '../../../../rule_monitoring';
import { buildAbsentColumnWarnings } from './build_absent_column_warnings';
import { toEndStageQuerySuffix } from './build_end_stage_clause';
import { EndStageLimitExceededError } from './end_stage_limit_exceeded_error';
import { buildRuleResultFieldsTraceMessage } from './build_rule_result_fields_trace_message';
import { ExceptionsInspectionFailedError } from './exceptions_inspection_failed_error';
import { InvalidExceptionValuesError } from './invalid_exception_values_error';
import { resolveEndStageItems } from './resolve_end_stage_items';
import { SkipReasonCode } from './types';
import type { ExceptionFunctionUsage } from './types';
import { fetchOutputColumns } from './fetch_output_columns';

export interface EndStageExceptionsResult {
  /** The query to run, with the `WHERE` stages of the exceptions at the end. */
  query: string;
  /** Warnings for the rule, about the items on columns that the query does not output. */
  warnings: string[];
  /** The ES|QL functions that the `WHERE` stages call, with the exception items and entries that need them. Empty when no stage is added. */
  usages: ExceptionFunctionUsage[];
}

/** Runs the request and, when it fails, throws `ExceptionsInspectionFailedError` with the reason of the failure. */
const withInspectionError = async <T>(request: () => Promise<T>): Promise<T> => {
  try {
    return await request();
  } catch (error) {
    throw new ExceptionsInspectionFailedError(error?.message);
  }
};

/**
 * Applies the exception items on the output columns of the query by appending `WHERE` stages to the query, and returns the
 * query to run. The output columns of the query are read for the type of each column, which the values of the items are written for.
 * An entry on a column that the query does not output is not written, and the result has a warning for it. The rule fails for an item that
 * cannot be written for the columns that the query outputs, because an item that is not applied lets alerts through: a value that cannot be
 * written for the type of its column, an operator or a column type that is not supported, an item without entries, or an item that the
 * exceptions API refuses (a nested or list entry, `os_types`, an "is one of" entry without values) and that was stored another way. An item
 * that never matches is the one case that does not fail the rule, because it excludes nothing.
 */
export const applyEndStageExceptions = async ({
  esClient,
  ruleExecutionLogger,
  query,
  items,
  probeFilter,
}: {
  esClient: ElasticsearchClient;
  ruleExecutionLogger: IRuleExecutionLogForExecutors;
  /** The query as the rule runs it, without the final limit. */
  query: string;
  /** The items that apply to the output columns, without the expired ones. */
  items: readonly ExceptionListItemSchema[];
  /** The `filter` of the request that the rule sends, which the request for the output columns carries too. */
  probeFilter?: estypes.QueryDslQueryContainer;
}): Promise<EndStageExceptionsResult> => {
  if (items.length === 0) {
    return { query, warnings: [], usages: [] };
  }

  const outputColumns = await withInspectionError(() =>
    fetchOutputColumns({ esClient, query, filter: probeFilter })
  );
  const { endStageItems, skippedItems } = resolveEndStageItems({
    items,
    outputColumns,
  });
  // An item that is not applied lets alerts through, so it fails the rule. Only an item that never matches is not a failure: it excludes
  // nothing, so skipping it changes nothing, and the rule only warns.
  const invalidItems = skippedItems.filter(({ code }) => code !== SkipReasonCode.ItemNeverMatches);
  if (invalidItems.length > 0) {
    throw new InvalidExceptionValuesError(invalidItems);
  }
  const endStages = toEndStageQuerySuffix(endStageItems, query.length);
  if ('limit' in endStages) {
    throw new EndStageLimitExceededError(endStages.limit);
  }

  const finalQuery = `${query}${endStages.suffix}`;
  const traceMessage = buildRuleResultFieldsTraceMessage(endStageItems);
  if (traceMessage !== undefined) {
    ruleExecutionLogger.trace(traceMessage);
  }
  const usages = endStageItems.flatMap(({ item, usages: entryUsages }) =>
    entryUsages.map((usage) => ({ ...usage, item }))
  );
  return {
    query: finalQuery,
    warnings: buildAbsentColumnWarnings({ endStageItems, skippedItems }),
    usages,
  };
};
