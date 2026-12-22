/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { logClusterShardFailuresEsql } from '../../../utils/log_cluster_shard_failures_esql';
import type { SearchAfterAndBulkCreateReturnType } from '../../../types';
import type { EsqlTable } from '../../esql_request';
import { buildUnsupportedFunctionWarning } from './build_unsupported_function_warning';
import { getExceptionStageCcsFailures } from './get_exception_stage_ccs_failures';
import type { ExceptionFunctionUsage } from './types';

/**
 * Adds the warnings for the cluster failures of a response. A cluster that does not know a function that only the exceptions at the end of the
 * query call gets a warning that names those exceptions, once for each execution. The other failures go to the generic warning.
 */
export const reportClusterFailures = ({
  response,
  result,
  usages,
  ruleQuery,
  isRuleAggregating,
  reportedClusters,
}: {
  response: EsqlTable;
  result: SearchAfterAndBulkCreateReturnType;
  /** The functions that the exceptions call. Empty when the rule has no exceptions at the end of the query. */
  usages: readonly ExceptionFunctionUsage[];
  /** The query that the exceptions are appended to. */
  ruleQuery: string;
  /** An aggregating query runs the stages at the end on the coordinator, so no cluster fails on them. */
  isRuleAggregating: boolean;
  /** The clusters that an earlier search of the execution already reported. */
  reportedClusters: Set<string>;
}): void => {
  const { failures, remainingDetails } = getExceptionStageCcsFailures({
    details: response?._clusters?.details,
    usages: isRuleAggregating ? [] : usages,
    ruleQuery,
  });
  for (const failure of failures) {
    if (!reportedClusters.has(failure.cluster)) {
      reportedClusters.add(failure.cluster);
      result.warningMessages.push(buildUnsupportedFunctionWarning(failure));
    }
  }
  logClusterShardFailuresEsql({
    response: { ...response, _clusters: { details: remainingDetails } },
    result,
  });
};
