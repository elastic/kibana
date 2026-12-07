/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { ClusterHealthState } from '@kbn/security-solution-detection-common';
import { getRuleStatsAggregation, normalizeRuleStatsAggregation } from './rule_stats';

export const getClusterHealthAggregation = (): Record<
  string,
  estypes.AggregationsAggregationContainer
> => {
  return getRuleStatsAggregation();
};

export const normalizeClusterHealthAggregationResult = (
  aggregations: Record<string, unknown> | undefined
): ClusterHealthState => {
  return normalizeRuleStatsAggregation(aggregations ?? {});
};
