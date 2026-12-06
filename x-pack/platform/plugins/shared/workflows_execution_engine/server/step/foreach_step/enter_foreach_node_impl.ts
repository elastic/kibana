/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EnterForeachNode } from '@kbn/workflows/graph';
import type { ForeachStepState } from './types';
import { ITERATION_STEP_TYPE, iterationStepIdFromIndex } from './utils';
import type { LoopBoundaryGuard } from '../../execution_guards/loop_boundary_guard';
import { isTemplateExpression } from '../../utils';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';
import type { NodeImplementation } from '../node_implementation';

export class EnterForeachNodeImpl implements NodeImplementation {
  constructor(
    private node: EnterForeachNode,
    private wfExecutionRuntimeManager: WorkflowExecutionRuntimeManager,
    private stepExecutionRuntime: StepExecutionRuntime,
    private workflowLogger: IWorkflowEventLogger,
    private loopBoundaryGuard?: LoopBoundaryGuard
  ) {}

  public async run(): Promise<void> {
    if (!this.stepExecutionRuntime.getCurrentStepState()) {
      await this.enterForeach();
    } else {
      await this.advanceIteration();
    }
  }

  private async enterForeach(): Promise<void> {
    this.stepExecutionRuntime.startStep();
    const foreachConfig = this.node.configuration.foreach;

    const foreachInput = Array.isArray(foreachConfig)
      ? JSON.stringify(foreachConfig)
      : foreachConfig;

    let evaluatedItems: unknown[];

    try {
      evaluatedItems = this.getItems();
      this.stepExecutionRuntime.setInput({
        foreach: foreachInput,
        items: evaluatedItems,
      });
    } catch (error) {
      this.stepExecutionRuntime.setInput({
        foreach: foreachInput,
      });

      throw error;
    }

    if (evaluatedItems.length === 0) {
      this.workflowLogger.logDebug(
        `Foreach step "${this.node.stepId}" has no items to iterate over. Skipping execution.`,
        {
          workflow: { step_id: this.node.stepId },
        }
      );
      this.stepExecutionRuntime.setCurrentStepState({
        total: 0,
      });
      this.stepExecutionRuntime.finishStep();
      this.wfExecutionRuntimeManager.navigateToNode(this.node.exitNodeId);
      return;
    }

    this.workflowLogger.logDebug(
      `Foreach step "${this.node.stepId}" will iterate over ${evaluatedItems.length} items.`,
      {
        workflow: { step_id: this.node.stepId },
      }
    );

    // Initialize foreach state — only store index and total to avoid
    // persisting the entire items array on every iteration.
    const foreachState = {
      index: 0,
      total: evaluatedItems.length,
    };

    this.stepExecutionRuntime.setCurrentStepState(foreachState);
    this.wfExecutionRuntimeManager.navigateToSynthetic({
      stepId: iterationStepIdFromIndex(foreachState.index),
      stepType: ITERATION_STEP_TYPE,
    });
    this.wfExecutionRuntimeManager.navigateToNextNode();
  }

  private async advanceIteration(): Promise<void> {
    const currentForeachState = this.stepExecutionRuntime.getCurrentStepState() as
      | ForeachStepState
      | undefined;

    if (!currentForeachState) {
      throw new Error(`Foreach state for step ${this.node.stepId} not found`);
    }

    const currentIndex = currentForeachState.index as number;

    const index = currentIndex + 1;

    if (index >= currentForeachState.total) {
      this.wfExecutionRuntimeManager.navigateToNode(this.node.exitNodeId);
      return;
    }

    // `index` iterations are done; this is the boundary before iteration `index + 1`.
    if (this.loopBoundaryGuard) {
      const refusal = await this.loopBoundaryGuard.check({
        execution: this.wfExecutionRuntimeManager.getWorkflowExecution(),
        stepId: this.node.stepId,
        loopType: 'foreach',
        iteration: index,
      });
      if (refusal) {
        this.workflowLogger.logInfo(
          `Foreach step "${this.node.stepId}" stopped before iteration ${
            index + 1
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

    const newForeachState: ForeachStepState = { index, total: currentForeachState.total };
    // Only persist index and total — no need to store the full items array.
    this.stepExecutionRuntime.setCurrentStepState(newForeachState);
    this.wfExecutionRuntimeManager.navigateToSynthetic({
      stepId: iterationStepIdFromIndex(index),
      stepType: ITERATION_STEP_TYPE,
    });
    this.wfExecutionRuntimeManager.navigateToNextNode();
  }

  private getItems(): unknown[] {
    const expression = this.node.configuration.foreach;
    let resolvedValue = this.processForeachConfiguration();

    if (typeof resolvedValue === 'string') {
      try {
        resolvedValue = JSON.parse(resolvedValue);
      } catch {
        throw new Error(`Unable to parse rendered value: ${resolvedValue}`);
      }
    }

    if (!Array.isArray(resolvedValue)) {
      throw new Error(
        `Foreach expression must evaluate to an array. ` +
          `Expression "${expression}" resolved to ${typeof resolvedValue}${
            resolvedValue === null
              ? ' (null)'
              : resolvedValue === undefined
                ? ' (undefined)'
                : `: ${JSON.stringify(resolvedValue).substring(0, 100)}${
                    JSON.stringify(resolvedValue).length > 100 ? '...' : ''
                  }`
          }. `
      );
    }

    return resolvedValue;
  }

  private processForeachConfiguration(): unknown {
    const expression = this.node.configuration.foreach;

    if (!expression) {
      throw new Error(
        'Foreach configuration is required. Please specify an array or expression that evaluates to an array.'
      );
    }

    if (Array.isArray(expression)) {
      return this.stepExecutionRuntime.contextManager.renderValueAccordingToContext(expression);
    }

    if (isTemplateExpression(expression)) {
      return this.stepExecutionRuntime.contextManager.evaluateExpressionInContext(expression);
    }

    return this.stepExecutionRuntime.contextManager.renderValueAccordingToContext(expression);
  }
}
