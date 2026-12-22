/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataSetGraphNode } from '@kbn/workflows/graph';
import { ExecutionError } from '@kbn/workflows/server';
import { type VariableWriteState, writeScopedVariables } from './write_scoped_variables';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';
import type { BaseStep, RunStepResult } from '../node_implementation';
import { BaseAtomicNodeImplementation } from '../node_implementation';

export interface DataSetStep extends BaseStep {
  with: Record<string, unknown>;
}

export class DataSetStepImpl extends BaseAtomicNodeImplementation<DataSetStep> {
  constructor(
    private node: DataSetGraphNode,
    stepExecutionRuntime: StepExecutionRuntime,
    workflowRuntime: WorkflowExecutionRuntimeManager,
    private workflowLogger: IWorkflowEventLogger,
    private variableWriteState: VariableWriteState
  ) {
    const dataSetStep: DataSetStep = {
      name: node.stepId,
      type: node.stepType,
      stepId: node.stepId,
      with: node.configuration.with || {},
      'max-step-size': node.configuration['max-step-size'],
    };
    super(dataSetStep, stepExecutionRuntime, undefined, workflowRuntime);
  }

  public override getInput(): Promise<Record<string, unknown>> {
    const withData = this.node.configuration.with || {};
    return this.stepExecutionRuntime.contextManager.renderObjectAccordingToContextAsync(withData);
  }

  protected override async _run(input: unknown): Promise<RunStepResult> {
    try {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        const error = new Error('Input must be an object with key-value pairs');
        this.workflowLogger.logError('Failed to set variables: invalid input type', error);
        return {
          input,
          output: undefined,
          error: ExecutionError.fromError(error).toSerializableObject(),
        };
      }

      const variables = input as Record<string, unknown>;
      const variableCount = Object.keys(variables).length;

      this.workflowLogger.logDebug(`Set ${variableCount} variable(s)`);

      return { input, output: variables, error: undefined };
    } catch (err) {
      const error = ExecutionError.fromError(err).toSerializableObject();
      this.workflowLogger.logError(
        'Failed to set variables',
        err instanceof Error ? err : new Error(String(err))
      );
      return { input, output: undefined, error };
    }
  }

  /**
   * Stores the accepted variables. A value that cannot be checked throws before any write.
   * Pass this step's stack frames so a parallel branch writes to its own directory.
   */
  protected override onOutputAccepted(output: unknown): void {
    if (typeof output !== 'object' || output === null || Array.isArray(output)) {
      return;
    }
    const variables = output as Record<string, unknown>;
    writeScopedVariables({
      variables: this.scrubSavedVariables(variables),
      stackFrames: this.stepExecutionRuntime.scopeStack.stackFrames,
      ...this.variableWriteState,
    });
  }

  /** Saved variable values, with this run's secrets removed. Throws when a value cannot be checked. */
  private scrubSavedVariables(variables: Record<string, unknown>): Record<string, unknown> {
    const scrubber =
      this.stepExecutionRuntime.contextManager.getDependencies().workflowSecrets?.scrubber;
    return scrubber ? scrubber.scrubRecord(variables) : variables;
  }
}
