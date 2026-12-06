/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EnterWhileNode } from '@kbn/workflows/graph';
import type { WhileStepState } from './types';
import type { LoopBoundaryGuard } from '../../execution_guards/loop_boundary_guard';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';
import type { NodeImplementation } from '../node_implementation';

export class EnterWhileNodeImpl implements NodeImplementation {
  constructor(
    private node: EnterWhileNode,
    private wfExecutionRuntimeManager: WorkflowExecutionRuntimeManager,
    private stepExecutionRuntime: StepExecutionRuntime,
    private workflowLogger: IWorkflowEventLogger,
    private loopBoundaryGuard?: LoopBoundaryGuard
  ) {}

  public async run(): Promise<void> {
    if (!this.stepExecutionRuntime.getCurrentStepState()) {
      this.enterWhile();
    } else {
      await this.advanceIteration();
    }
  }

  private enterWhile(): void {
    this.stepExecutionRuntime.startStep();
    this.stepExecutionRuntime.setInput({
      condition: this.node.configuration.condition,
    });

    this.workflowLogger.logDebug(`While step "${this.node.stepId}" starting first iteration.`, {
      workflow: { step_id: this.node.stepId },
    });
    const whileState: WhileStepState = { iteration: 0 };
    this.stepExecutionRuntime.setCurrentStepState(whileState);
    this.wfExecutionRuntimeManager.enterScope('0');
    this.wfExecutionRuntimeManager.navigateToNextNode();
  }

  private async advanceIteration(): Promise<void> {
    const whileState = this.stepExecutionRuntime.getCurrentStepState() as
      | WhileStepState
      | undefined;

    if (!whileState) {
      throw new Error(`While state for step ${this.node.stepId} not found`);
    }

    const iteration = whileState.iteration + 1;

    // `iteration` iterations are done; this is the boundary before iteration `iteration + 1`.
    if (this.loopBoundaryGuard) {
      const refusal = await this.loopBoundaryGuard.check({
        execution: this.wfExecutionRuntimeManager.getWorkflowExecution(),
        stepId: this.node.stepId,
        loopType: 'while',
        iteration,
      });
      if (refusal) {
        this.workflowLogger.logInfo(
          `While step "${this.node.stepId}" stopped before iteration ${
            iteration + 1
          }: ${refusal.reason}`,
          { workflow: { step_id: this.node.stepId } }
        );
        await this.wfExecutionRuntimeManager.cancelBySystem(
          refusal.reason,
          this.stepExecutionRuntime
        );
        return;
      }
    }

    this.stepExecutionRuntime.setCurrentStepState({ iteration });
    this.wfExecutionRuntimeManager.enterScope(iteration.toString());
    this.wfExecutionRuntimeManager.navigateToNextNode();
  }
}
