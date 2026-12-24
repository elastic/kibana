/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 } from 'uuid';
import type { JsonValue } from '@kbn/utility-types';
import type { StackFrame } from '@kbn/workflows';
import { buildVariableStorageId, MAIN_VARIABLE_SCOPE } from '@kbn/workflows/server';
import type { StepIoService } from '../../workflow_context_manager/step_io_service';
import type { WorkflowExecutionState } from '../../workflow_context_manager/workflow_execution_state';
import {
  hasVariableDirectory,
  upsertVariableDirectoryEntries,
  type WorkflowVariableDirectory,
} from '../../workflow_context_manager/workflow_variable_directory';
import {
  buildVariableScopeToken,
  listParallelEnterScopes,
  resolveBranchSyntheticStepExecutionId,
} from '../../workflow_context_manager/workflow_variable_scope';
import { safeOutputSize } from '../errors';

export interface VariableWriteState {
  workflowExecutionState: Pick<
    WorkflowExecutionState,
    | 'getWorkflowExecution'
    | 'updateWorkflowExecution'
    | 'getStepExecution'
    | 'upsertStep'
    | 'getLatestStepExecution'
  >;
  stepIoService: Pick<StepIoService, 'write'>;
}

/**
 * Writes each root key as a scoped variable IO document and updates the
 * matching directory (workflow main, or the active parallel-branch synthetic).
 *
 * Callers must pass the step's own stack frames — under concurrent parallel
 * fan-out the shared workflow cursor is not a reliable branch scope source.
 */
export const writeScopedVariables = ({
  variables,
  stackFrames,
  workflowExecutionState,
  stepIoService,
}: VariableWriteState & {
  variables: Record<string, unknown>;
  stackFrames: readonly StackFrame[];
}): void => {
  const workflowExecution = workflowExecutionState.getWorkflowExecution();
  const scope = buildVariableScopeToken(stackFrames);
  const entries: Array<{ name: string; ioId: string }> = [];

  for (const [name, value] of Object.entries(variables)) {
    const storageId = buildVariableStorageId({
      workflowExecutionId: workflowExecution.id,
      scope,
      name,
    });
    const doc = stepIoService.write({
      ioId: v4(),
      executionId: storageId,
      contextId: `${scope}:${name}`,
      type: 'variable',
      value: value as JsonValue,
      sizeBytes: safeOutputSize(value) ?? undefined,
    });
    entries.push({ name, ioId: doc.id });
  }

  if (scope === MAIN_VARIABLE_SCOPE) {
    workflowExecutionState.updateWorkflowExecution({
      state: {
        ...workflowExecution.state,
        variables: upsertVariableDirectoryEntries(workflowExecution.state?.variables, entries),
      },
    });
    return;
  }

  writeBranchScopeVariableDirectory({ stackFrames, entries, workflowExecutionState });
};

/**
 * Updates the innermost parallel-branch synthetic `state.variables`.
 * Ensures the workflow carries an (possibly empty) main directory so the run
 * stays on the new-path read planner after a branch-only first `data.set`.
 */
const writeBranchScopeVariableDirectory = ({
  stackFrames,
  entries,
  workflowExecutionState,
}: {
  stackFrames: readonly StackFrame[];
  entries: ReadonlyArray<{ name: string; ioId: string }>;
  workflowExecutionState: VariableWriteState['workflowExecutionState'];
}): void => {
  const enters = listParallelEnterScopes(stackFrames);
  const innermost = enters[enters.length - 1];
  if (!innermost) {
    throw new Error('Branch-scoped variable write requires an enter-parallel scope');
  }

  const syntheticId = resolveBranchSyntheticStepExecutionId(
    workflowExecutionState,
    stackFrames,
    innermost
  );
  if (!syntheticId) {
    throw new Error(
      `Missing synthetic parallel-branch step execution for ${innermost.stepId} branch ${innermost.scopeId}`
    );
  }

  const synthetic = workflowExecutionState.getStepExecution(syntheticId);
  if (!synthetic) {
    throw new Error(`Synthetic parallel-branch step execution not found: ${syntheticId}`);
  }

  const previousDirectory = (
    synthetic.state as { variables?: WorkflowVariableDirectory } | undefined
  )?.variables;
  workflowExecutionState.upsertStep({
    id: syntheticId,
    stepId: synthetic.stepId,
    state: {
      ...synthetic.state,
      variables: upsertVariableDirectoryEntries(previousDirectory, entries),
    },
  });

  const workflowExecution = workflowExecutionState.getWorkflowExecution();
  if (!hasVariableDirectory(workflowExecution.state)) {
    workflowExecutionState.updateWorkflowExecution({
      state: {
        ...workflowExecution.state,
        variables: {},
      },
    });
  }
};
