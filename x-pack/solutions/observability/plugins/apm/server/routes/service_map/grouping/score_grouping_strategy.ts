/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ServiceGroupingMetrics,
  ServiceGroupingPartition,
  ServiceMapGroup,
} from '@kbn/apm-types';
import {
  READABLE_MAX_GROUPS,
  READABLE_MAX_LARGEST_GROUP_SHARE,
  SCORING_COMFORTABLE_MAX_GROUPS,
  SCORING_COMFORTABLE_MIN_GROUPS,
  SCORING_MAX_SINGLETON_SHARE,
  SCORING_MIN_COVERAGE,
  SCORING_MIN_GROUPS,
  SCORING_MIN_LOCALITY,
  SCORING_NO_GROUPS_METRICS,
  SCORING_NO_GROUPS_SCORE,
  SCORING_WEIGHTS,
} from './constants';
import type { WeightedEdge } from './types';
import {
  computeGroupingBalance,
  computeGroupingLocality,
  computeGroupingModularity,
  groupSizes,
  verifyEdges,
} from './utils';

/** Whether a group holds the services its strategy couldn't place. Every kind needs a flag. */
const IS_CATCH_ALL_KIND: Readonly<Record<ServiceMapGroup['kind'], boolean>> = {
  savedGroup: false,
  attribute: false,
  calls: false,
  // services called by many are a real group, scored like the others
  shared: false,
  notConnected: true,
  noValue: true,
  noSavedGroup: true,
};

/** How well a strategy's groups read. */
export interface StrategyScore {
  /** Whether the groups pass every readability check. */
  passes: boolean;
  /** Higher reads better. Only comparable between strategies of the same map. */
  score: number;
  metrics: ServiceGroupingMetrics;
}

/**
 * Scores a strategy's groups on how well they follow the calls and read on screen.
 * `services` is the list the partition's assignment indexes, and `edges` must come from
 * `getCallGraphEdges` for these same services.
 *
 * A strategy passes with enough coverage, a group count between `SCORING_MIN_GROUPS` and
 * `READABLE_MAX_GROUPS`, no group too large, few services alone in a group and most calls inside
 * groups. Its score adds up locality, modularity, balance and coverage, and takes off a penalty
 * when the group count is outside the comfortable range.
 */
export function scoreGroupingStrategy({
  partition: { groups, assignment },
  services,
  edges,
}: {
  partition: ServiceGroupingPartition;
  services: readonly string[];
  edges: readonly WeightedEdge[];
}): StrategyScore {
  verifyEdges({ edges, services: new Set(services) });

  const groupOfCovered = new Map<string, number>();
  services.forEach((service, index) => {
    const group = assignment[index];
    if (!IS_CATCH_ALL_KIND[groups[group].kind]) {
      groupOfCovered.set(service, group);
    }
  });
  const covered = groupOfCovered.size;
  const sizes = [...groupSizes(groupOfCovered).values()];
  const groupCount = sizes.length;

  if (groupCount === 0) {
    return {
      passes: false,
      score: SCORING_NO_GROUPS_SCORE,
      metrics: SCORING_NO_GROUPS_METRICS,
    };
  }

  // For the call measures, each catch-all service is a group of its own, so a call into it leaves
  // the caller's group. Calls between catch-all services say nothing about the groups, so they're left out.
  const groupForCalls = new Map(groupOfCovered);
  services.forEach((service, index) => {
    if (!groupOfCovered.has(service)) {
      groupForCalls.set(service, groups.length + index);
    }
  });
  const callsOfCovered = edges.filter(
    ({ source, target }) => groupOfCovered.has(source) || groupOfCovered.has(target)
  );

  const coverage = covered / services.length;
  const locality = computeGroupingLocality({ groups: groupForCalls, edges: callsOfCovered });
  const modularity = computeGroupingModularity({ groups: groupForCalls, edges: callsOfCovered });
  const balance = computeGroupingBalance({ sizes, covered });
  const largest = sizes.reduce((max, size) => Math.max(max, size), 0);
  const largestGroupShare = largest / services.length;
  const singletonShare = sizes.filter((size) => size === 1).length / covered;

  const passes =
    coverage >= SCORING_MIN_COVERAGE &&
    groupCount >= SCORING_MIN_GROUPS &&
    groupCount <= READABLE_MAX_GROUPS &&
    largestGroupShare <= READABLE_MAX_LARGEST_GROUP_SHARE &&
    singletonShare <= SCORING_MAX_SINGLETON_SHARE &&
    locality >= SCORING_MIN_LOCALITY;

  const score =
    SCORING_WEIGHTS.locality * locality +
    SCORING_WEIGHTS.modularity * modularity +
    SCORING_WEIGHTS.balance * balance +
    SCORING_WEIGHTS.coverage * coverage -
    SCORING_WEIGHTS.groupCountOutOfRange * groupCountPenalty(groupCount);

  const metrics: ServiceGroupingMetrics = {
    coverage,
    locality,
    modularity,
    balance,
    groupCount,
    largestGroupShare,
    singletonShare,
  };
  return { passes, score, metrics };
}

/** How many doublings the group count is outside the comfortable range, 0 inside it. */
function groupCountPenalty(groupCount: number): number {
  if (groupCount < SCORING_COMFORTABLE_MIN_GROUPS) {
    return Math.log2(SCORING_COMFORTABLE_MIN_GROUPS / groupCount);
  }
  if (groupCount > SCORING_COMFORTABLE_MAX_GROUPS) {
    return Math.log2(groupCount / SCORING_COMFORTABLE_MAX_GROUPS);
  }
  return 0;
}
