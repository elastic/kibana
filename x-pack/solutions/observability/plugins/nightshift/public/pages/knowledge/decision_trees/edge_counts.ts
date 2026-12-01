/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  decisionEdgeKey,
  type DecisionEdgeCounts,
  type DecisionTreeCounts,
} from '@kbn/nightshift-decision-trees';

/** Indexes a tree's edge counts by edge key, so parsed edges can look up their own counts. */
export const edgeCountsByKey = (
  counts: DecisionTreeCounts | undefined
): Map<string, DecisionEdgeCounts> =>
  new Map((counts?.edges ?? []).map((edgeCounts) => [decisionEdgeKey(edgeCounts), edgeCounts]));

/** Reinforced counts are floats; show at most two decimals. */
export const formatCount = (value: number): string => String(Math.round(value * 100) / 100);
