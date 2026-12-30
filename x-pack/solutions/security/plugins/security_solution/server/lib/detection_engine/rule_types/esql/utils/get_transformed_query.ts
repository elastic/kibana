/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectMetadataColumns, ESQL_SOURCE_METADATA_COLUMNS } from '@kbn/securitysolution-utils';
import type { IRuleExecutionLogForExecutors } from '../../../rule_monitoring';
import { validateEsqlQuery } from './validate_esql_query';

export interface TransformedQueryResult {
  query: string;
  injectionFailureReason?: string;
  /** The runtime and alias field names that every KEEP of the query was widened with. */
  extraKeepColumns: string[];
}

/**
 * Prepares the query of a non-aggregating rule for the one-request executor: `METADATA _id,
 * _index, _version, _source` is upserted and every KEEP is widened with those names and the
 * runtime/alias field names. When the widened query fails validation, the runtime/alias names
 * are dropped first; when that still fails, the original query is used.
 */
export const getTransformedQuery = async ({
  originalQuery,
  ruleExecutionLogger,
  isAggregating,
  extraKeepColumns = [],
}: {
  originalQuery: string;
  ruleExecutionLogger: IRuleExecutionLogForExecutors;
  isAggregating: boolean;
  extraKeepColumns?: string[];
}): Promise<TransformedQueryResult> => {
  if (isAggregating) {
    return { query: originalQuery, extraKeepColumns: [] };
  }

  const candidateKeepColumns = extraKeepColumns.length > 0 ? [extraKeepColumns, []] : [[]];
  let lastFailureReason = '';

  for (const keepColumns of candidateKeepColumns) {
    let candidateQuery: string;
    try {
      candidateQuery = injectMetadataColumns(originalQuery, {
        metadataColumns: ESQL_SOURCE_METADATA_COLUMNS,
        extraKeepColumns: keepColumns,
      });
    } catch (error) {
      ruleExecutionLogger.warn(
        `Failed to inject METADATA _id into ES|QL query: ${error?.message}. Using original query.`
      );
      return {
        query: originalQuery,
        injectionFailureReason: error?.message ?? 'Unknown error',
        extraKeepColumns: [],
      };
    }

    if (candidateQuery === originalQuery) {
      return { query: originalQuery, extraKeepColumns: keepColumns };
    }

    const isValid = await validateEsqlQuery({ query: candidateQuery, ruleExecutionLogger });
    if (isValid) {
      ruleExecutionLogger.trace('Transformed ES|QL query validated');
      return { query: candidateQuery, extraKeepColumns: keepColumns };
    }

    lastFailureReason =
      keepColumns.length > 0
        ? `Transformed query with the runtime and alias fields ${keepColumns.join(
            ', '
          )} failed ES|QL validation`
        : 'Transformed query failed ES|QL validation';
    if (keepColumns.length > 0) {
      ruleExecutionLogger.warn(`${lastFailureReason}. Retrying without them.`);
    }
  }

  return {
    query: originalQuery,
    injectionFailureReason: lastFailureReason,
    extraKeepColumns: [],
  };
};
