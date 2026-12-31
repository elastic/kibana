/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParallelConcurrencyObject, StackFrame } from '@kbn/workflows';
import { DEFAULT_PARALLEL_CONCURRENCY, DEFAULT_PARALLEL_MAX_CONCURRENCY } from '@kbn/workflows';
import type { EnterParallelNode } from '@kbn/workflows/graph';
import type { ParallelBranchState, ParallelStepState } from './types';
import { WorkflowScopeStack } from '../../workflow_context_manager/workflow_scope_stack';

/** Derive each branch's scope from the same parent scope during execution and wake checks. */
export const buildParallelBranchScope = (
  node: EnterParallelNode,
  base: StackFrame[],
  index: number
): StackFrame[] =>
  WorkflowScopeStack.fromStackFrames(base).enterScope({
    nodeId: node.id,
    nodeType: node.type,
    stepId: node.stepId,
    scopeId: index.toString(),
  }).stackFrames;

export const TERMINAL_BRANCH_STATUSES = new Set<ParallelBranchState['status']>([
  'completed',
  'failed',
  'skipped',
  'timed_out',
]);

type ParallelMode = 'fail-fast' | 'settled';
const DEFAULT_PARALLEL_MODE: ParallelMode = 'fail-fast';

export function resolveMode(node: EnterParallelNode): ParallelMode {
  return (node.configuration.mode as ParallelMode | undefined) ?? DEFAULT_PARALLEL_MODE;
}

export function resolveConcurrency(node: EnterParallelNode): {
  max: number;
  countWaiting: boolean;
} {
  const concurrency = node.configuration.concurrency;
  if (concurrency == null) {
    return { max: DEFAULT_PARALLEL_CONCURRENCY, countWaiting: true };
  }
  if (typeof concurrency === 'number') {
    return { max: clampConcurrency(concurrency), countWaiting: true };
  }
  const obj = concurrency as ParallelConcurrencyObject;
  return {
    max: clampConcurrency(obj.max ?? DEFAULT_PARALLEL_CONCURRENCY),
    countWaiting: obj['count-waiting'] ?? true,
  };
}

// Defensive runtime clamp: schema validation already rejects values above the
// ceiling, but the engine must never let a malformed/legacy definition pin a
// worker with an unbounded lane count.
function clampConcurrency(requested: number): number {
  return Math.min(Math.max(1, requested), DEFAULT_PARALLEL_MAX_CONCURRENCY);
}

/**
 * Whether the next tick would advance at least one branch, mirroring the
 * tick's scheduling gate: a started non-terminal branch that is not parked in
 * a durable wait, or a pending branch that is not blocked by fail-fast and has
 * a free concurrency slot.
 */
export function hasRunnableBranch(
  node: EnterParallelNode,
  state: Pick<ParallelStepState, 'branches'>
): boolean {
  const { max, countWaiting } = resolveConcurrency(node);
  const failFast = resolveMode(node) === 'fail-fast';
  const hasFailure = state.branches.some((b) => b.status === 'failed' || b.status === 'timed_out');
  const slotsInUse = state.branches.filter((b) => {
    if (TERMINAL_BRANCH_STATUSES.has(b.status)) return false;
    if (b.status !== 'running') return false;
    if (countWaiting) return true;
    return !b.waiting;
  }).length;
  return state.branches.some((branch) => {
    if (TERMINAL_BRANCH_STATUSES.has(branch.status)) {
      return false;
    }
    if (branch.started) {
      return !branch.waiting;
    }
    if (failFast && hasFailure) {
      return false;
    }
    return slotsInUse < max;
  });
}
