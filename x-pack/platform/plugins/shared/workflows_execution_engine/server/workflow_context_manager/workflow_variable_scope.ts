/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StackFrame } from '@kbn/workflows';
import { MAIN_VARIABLE_SCOPE } from '@kbn/workflows/server';
import { getParallelBranchScopes } from './parallel_branch_scope';
import type { WorkflowExecutionState } from './workflow_execution_state';
import type { WorkflowVariableDirectory } from './workflow_variable_directory';
import type { ParallelBranchState, ParallelStepState } from '../step/parallel_step/types';

/** An enter-parallel scope on the stack with the owning parallel step id. */
export interface ParallelEnterScopeRef {
  nodeId: string;
  stepId: string;
  scopeId: string;
}

/**
 * Lists every `enter-parallel` scope on the stack (outermost first), pairing each
 * with the frame `stepId` (the parallel step) so synthetic branch docs can be found.
 */
export function listParallelEnterScopes(
  stackFrames: readonly StackFrame[]
): ParallelEnterScopeRef[] {
  const scopes: ParallelEnterScopeRef[] = [];
  for (const frame of stackFrames) {
    for (const scope of frame.nestedScopes) {
      if (scope.nodeType === 'enter-parallel' && scope.scopeId !== undefined) {
        scopes.push({
          nodeId: scope.nodeId,
          stepId: frame.stepId,
          scopeId: scope.scopeId,
        });
      }
    }
  }
  return scopes;
}

/**
 * Scope token for variable IO ids: `main`, or the full parallel branch lineage
 * (`fanOut:branch[/fanOut:branch…]`) so nested fan-outs do not collide.
 */
export function buildVariableScopeToken(stackFrames: readonly StackFrame[]): string {
  const branches = getParallelBranchScopes(stackFrames);
  if (branches.length === 0) {
    return MAIN_VARIABLE_SCOPE;
  }
  return branches.map((branch) => `${branch.fanOut}:${branch.branch}`).join('/');
}

/** Reads `syntheticStepExecutionId` for one parallel branch from the parallel step state. */
export function resolveBranchSyntheticStepExecutionId(
  state: Pick<WorkflowExecutionState, 'getLatestStepExecution'>,
  stackFrames: readonly StackFrame[],
  enter: ParallelEnterScopeRef
): string | undefined {
  const parallelExec = state.getLatestStepExecution(enter.stepId, stackFrames);
  const parallelState = parallelExec?.state as ParallelStepState | undefined;
  const branch = parallelState?.branches?.[Number(enter.scopeId)] as
    | ParallelBranchState
    | undefined;
  return branch?.syntheticStepExecutionId;
}

/** One visible variable: the document id and the scope layer that supplied it. */
export interface VisibleVariableBinding {
  ioId: string;
  /** Scope token from {@link buildVariableScopeToken} for the owning layer. */
  scope: string;
}

/**
 * Visible `varName → { ioId, scope }` for the current stack: main, then each
 * ancestor branch directory outermost-first (inner shadows outer / main).
 * `scope` is the layer that supplied the name, so a read can rebuild the cache slot.
 */
export function resolveVisibleVariableBindings(
  state: WorkflowExecutionState,
  stackFrames: readonly StackFrame[]
): Record<string, VisibleVariableBinding> | undefined {
  const workflowState = state.getWorkflowExecution().state;
  if (workflowState?.variables === undefined) {
    return undefined;
  }

  const bindings: Record<string, VisibleVariableBinding> = {};
  for (const [name, ioId] of Object.entries(workflowState.variables)) {
    bindings[name] = { ioId, scope: MAIN_VARIABLE_SCOPE };
  }

  const path: string[] = [];
  const branchTokens: string[] = [];
  for (const frame of stackFrames) {
    for (const scope of frame.nestedScopes) {
      if (scope.nodeType === 'enter-parallel') {
        const fanOut = [...path, scope.nodeId].join('/');
        branchTokens.push(`${fanOut}:${scope.scopeId ?? ''}`);
        if (scope.scopeId !== undefined) {
          const branchDirectory = branchDirectoryForEnter(state, stackFrames, {
            nodeId: scope.nodeId,
            stepId: frame.stepId,
            scopeId: scope.scopeId,
          });
          if (branchDirectory) {
            const scopeToken = branchTokens.join('/');
            for (const [name, ioId] of Object.entries(branchDirectory)) {
              bindings[name] = { ioId, scope: scopeToken };
            }
          }
        }
      }
      path.push(`${scope.nodeId}:${scope.scopeId ?? ''}`);
    }
  }
  return bindings;
}

/** Visible `varName → ioId` map for the current stack. */
export function resolveVisibleVariableDirectory(
  state: WorkflowExecutionState,
  stackFrames: readonly StackFrame[]
): WorkflowVariableDirectory | undefined {
  const bindings = resolveVisibleVariableBindings(state, stackFrames);
  if (!bindings) {
    return undefined;
  }
  const directory: WorkflowVariableDirectory = {};
  for (const [name, binding] of Object.entries(bindings)) {
    directory[name] = binding.ioId;
  }
  return directory;
}

function branchDirectoryForEnter(
  state: WorkflowExecutionState,
  stackFrames: readonly StackFrame[],
  enter: ParallelEnterScopeRef
): WorkflowVariableDirectory | undefined {
  const syntheticId = resolveBranchSyntheticStepExecutionId(state, stackFrames, enter);
  if (!syntheticId) {
    return undefined;
  }
  const synthetic = state.getStepExecution(syntheticId);
  const branchState = synthetic?.state as { variables?: WorkflowVariableDirectory } | undefined;
  return branchState?.variables;
}
