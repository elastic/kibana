/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SyntheticGraphNode } from '@kbn/workflows/graph';

/** Step type for the synthetic per-branch container (owns `state.variables`). */
export const PARALLEL_BRANCH_STEP_TYPE = 'parallel-branch';

/** Stable stepId for the synthetic branch container at fan-out index. */
export function parallelBranchStepId(index: number): string {
  return `branch-${index}`;
}

/** Synthetic enter node used to start/finish the branch container step execution. */
export function createParallelBranchSyntheticNode(
  ownerNodeId: string,
  index: number
): SyntheticGraphNode {
  const stepId = parallelBranchStepId(index);
  return {
    id: `enterSynthetic_${ownerNodeId}_${stepId}`,
    type: `enter-${PARALLEL_BRANCH_STEP_TYPE}`,
    stepId,
    stepType: PARALLEL_BRANCH_STEP_TYPE,
    isSynthetic: true,
  };
}
