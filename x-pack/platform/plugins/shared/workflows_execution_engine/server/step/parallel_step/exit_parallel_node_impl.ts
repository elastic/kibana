/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParallelBranchState, ParallelStepState } from './types';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { StepIoRef, StepIoService } from '../../workflow_context_manager/step_io_service';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { WorkflowVariableDirectory } from '../../workflow_context_manager/workflow_variable_directory';
import { buildVariableScopeToken } from '../../workflow_context_manager/workflow_variable_scope';
import {
  type VariableWriteState,
  writeScopedVariables,
} from '../data_set_step/write_scoped_variables';
import type { NodeImplementation } from '../node_implementation';

/**
 * Runs after enter-parallel finishes the step (aggregate + terminal write) and
 * navigates here. Owns parallel-v1 join promote of branch-scoped variables onto
 * main, then advances the cursor past the parallel block.
 */
export class ExitParallelNodeImpl implements NodeImplementation {
  constructor(
    private stepExecutionRuntime: StepExecutionRuntime,
    private wfExecutionRuntimeManager: WorkflowExecutionRuntimeManager,
    private workflowExecutionState: VariableWriteState['workflowExecutionState'],
    private stepIoService: VariableWriteState['stepIoService'] & Pick<StepIoService, 'readBatch'>
  ) {}

  public async run(): Promise<void> {
    const state = this.stepExecutionRuntime.getCurrentStepState() as ParallelStepState | undefined;
    if (state?.branches) {
      await this.promoteBranchVariablesToMain(state.branches);
    }
    this.wfExecutionRuntimeManager.navigateToNextNode();
  }

  /**
   * Parallel v1 join promote: folds each started branch’s variable directory onto
   * main (ascending index last-wins) and rewrites values under main-scope IO.
   */
  private async promoteBranchVariablesToMain(
    branches: ReadonlyArray<Pick<ParallelBranchState, 'index' | 'syntheticStepExecutionId'>>
  ): Promise<void> {
    // name → winning branch IO document (later branch index overwrites).
    const winningRefs = new Map<string, StepIoRef>();

    for (const branch of [...branches].sort((left, right) => left.index - right.index)) {
      if (branch.syntheticStepExecutionId) {
        const stepExecution = this.workflowExecutionState.getStepExecution(
          branch.syntheticStepExecutionId
        );
        const directory = (
          stepExecution?.state as { variables?: WorkflowVariableDirectory } | undefined
        )?.variables;
        if (directory) {
          const scope = buildVariableScopeToken(stepExecution?.scopeStack ?? []);
          for (const [name, ioId] of Object.entries(directory)) {
            winningRefs.set(name, { ioId, contextId: `${scope}:${name}`, type: 'variable' });
          }
        }
      }
    }

    if (winningRefs.size === 0) {
      return;
    }

    const batch = await this.stepIoService.readBatch([...winningRefs.values()]);
    const promoted: Record<string, unknown> = {};
    for (const [name, ref] of winningRefs) {
      const value = batch.get(ref.ioId);
      if (value !== undefined) {
        promoted[name] = value;
      }
    }

    if (Object.keys(promoted).length === 0) {
      return;
    }

    writeScopedVariables({
      variables: promoted,
      stackFrames: [],
      workflowExecutionState: this.workflowExecutionState,
      stepIoService: this.stepIoService,
    });
  }
}
