/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowExecution, StackFrame } from '@kbn/workflows';
import { WorkflowScopeStack } from './workflow_scope_stack';
import { buildStepExecutionId } from '../utils/build_step_execution_id/build_step_execution_id';

/**
 * Guards against duplicate node entries in stack frames by removing the current node if it exists on top.
 *
 * This defensive function ensures stack frame consistency before creating a step execution runtime.
 * During workflow execution, scope entry (via `enterScope()`) can occur for the same node that is
 * about to execute, resulting in the node appearing on top of its own stack frames. This function
 * detects and removes such self-references to prevent context resolution issues and maintain clean
 * execution state.
 *
 * @param nodeId - The ID of the node for which the step execution runtime is being created
 * @param stackFrames - The current stack frames from the workflow execution
 * @returns Modified stack frames with the current node removed if it was on top, otherwise unchanged
 *
 * @example
 * ```typescript
 * // Scenario: "enter-foreach" node just called enterScope() for itself
 * // stackFrames = [{stepId: "loop", nestedScopes: [{nodeId: "enter-foreach", ...}]}]
 * const cleaned = removeCurrentNodeFromStackFrames("enter-foreach", stackFrames);
 * // cleaned = [] - the self-reference is removed
 * ```
 */
export function removeCurrentNodeFromStackFrames(
  nodeId: string,
  stackFrames: StackFrame[]
): StackFrame[] {
  const workflowScopeStack = WorkflowScopeStack.fromStackFrames(stackFrames);

  if (workflowScopeStack.isEmpty()) {
    return stackFrames;
  }

  const onTop = workflowScopeStack.getCurrentScope();

  if (onTop.nodeId === nodeId) {
    return workflowScopeStack.exitScope().stackFrames;
  }

  return stackFrames;
}

// HITL node IDs are step IDs. The scope distinguishes iterations of the same wait.
export const getWaitingStepExecutionId = (
  executionId: string,
  { currentNodeId, scopeStack }: Pick<EsWorkflowExecution, 'currentNodeId' | 'scopeStack'>
): string | undefined =>
  currentNodeId
    ? buildStepExecutionId(
        executionId,
        currentNodeId,
        removeCurrentNodeFromStackFrames(currentNodeId, scopeStack ?? [])
      )
    : undefined;
