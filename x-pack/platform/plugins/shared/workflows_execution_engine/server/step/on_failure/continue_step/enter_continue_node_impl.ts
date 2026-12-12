/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EnterContinueNode } from '@kbn/workflows/graph';
import type { StepExecutionRuntime } from '../../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../../workflow_event_logger';
import type { NodeImplementation, NodeWithErrorCatching } from '../../node_implementation';

export class EnterContinueNodeImpl implements NodeImplementation, NodeWithErrorCatching {
  constructor(
    private node: EnterContinueNode,
    private workflowRuntime: WorkflowExecutionRuntimeManager,
    private workflowLogger: IWorkflowEventLogger
  ) {}

  public run(): void {
    this.workflowRuntime.navigateToNextNode();
  }

  public async catchError(failedContext: StepExecutionRuntime): Promise<void> {
    const { condition } = this.node.configuration;
    if (typeof condition === 'string') {
      await failedContext.contextManager.prepareContext(condition);
    }

    const shouldContinue = failedContext.contextManager.evaluateBooleanExpressionInContext(
      condition,
      {
        error: failedContext.stepExecution?.error,
      }
    );

    if (!shouldContinue) {
      this.workflowLogger.logDebug(`Condition for continue step not met, propagating error.`);
      return;
    }

    this.workflowLogger.logDebug(`Error caught, continuing execution.`);
    // The failed step's record says it FAILED and nothing else; note that the run went on past it,
    // so a reader (the execution graph) can tell this failure from one that ended the run.
    if (failedContext.stepExecutionExists()) {
      failedContext.setCurrentStepState({
        ...failedContext.getCurrentStepState(),
        continued: true,
      });
    }
    // Continue step should always go to exit continue node to continue execution
    // regardless of any errors that occurred within its scope
    this.workflowRuntime.navigateToNode(this.node.exitNodeId);
    this.workflowRuntime.setWorkflowError(undefined);
  }
}
