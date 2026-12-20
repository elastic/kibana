/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflowStepExecution, SerializedError } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type {
  StepExecutionField,
  StepExecutionRepository,
} from '../../server/repositories/step_execution_repository';

export class StepExecutionRepositoryMock implements Required<StepExecutionRepository> {
  public stepExecutions = new Map<string, EsWorkflowStepExecution>();
  /**
   * Copies stored IO onto a step document after each upsert. The engine no
   * longer persists `input` / `output` on the step record; tests still read them there.
   */
  private projectStoredIo: ((step: EsWorkflowStepExecution) => void) | undefined;

  /**
   * When true, drop `output` (and `input`) from stored docs after each upsert.
   * Use for heap measurement so the fake ES store does not retain every payload.
   * Default false — rehydration / eviction suites assert on stored output.
   */
  public discardOutputsAfterUpsert = false;

  public setIoProjection(project: (step: EsWorkflowStepExecution) => void): void {
    this.projectStoredIo = project;
  }
  public searchStepExecutionsByExecutionId(
    executionId: string
  ): Promise<EsWorkflowStepExecution[]> {
    return Promise.resolve(
      Array.from(this.stepExecutions.values()).filter((step) => step.workflowRunId === executionId)
    );
  }

  public getStepExecutionsByIds(
    stepExecutionIds: string[],
    sourceIncludes?: StepExecutionField[],
    sourceExcludes?: StepExecutionField[]
  ): Promise<EsWorkflowStepExecution[]> {
    const results = stepExecutionIds
      .map((id) => this.stepExecutions.get(id) || null)
      .filter((step): step is EsWorkflowStepExecution => step !== null)
      .map((step) => {
        const filtered = { ...step };
        if (sourceIncludes?.length) {
          const includeSet = new Set<string>(sourceIncludes);
          for (const key of Object.keys(filtered)) {
            if (!includeSet.has(key)) {
              delete (filtered as Record<string, unknown>)[key];
            }
          }
        }
        if (sourceExcludes?.length) {
          for (const field of sourceExcludes) {
            delete (filtered as Record<string, unknown>)[field];
          }
        }
        return filtered;
      });
    return Promise.resolve(results);
  }

  public getStepExecutionsByWorkflowExecution(
    workflowExecutionId: string,
    _stepExecutionIds?: string[]
  ): Promise<EsWorkflowStepExecution[]> {
    return this.searchStepExecutionsByExecutionId(workflowExecutionId);
  }

  public async getNonTerminalStepExecutionsByWorkflowExecution(
    workflowExecutionId: string,
    stepExecutionIds?: string[],
    options?: { signal?: AbortSignal }
  ): Promise<EsWorkflowStepExecution[]> {
    options?.signal?.throwIfAborted();
    const steps = await this.getStepExecutionsByWorkflowExecution(
      workflowExecutionId,
      stepExecutionIds
    );
    return steps.filter((step) => !isTerminalStatus(step.status));
  }

  public async markNonTerminalStepsFailed(
    workflowExecutionId: string,
    error: SerializedError
  ): Promise<void> {
    const stepExecutions = await this.searchStepExecutionsByExecutionId(workflowExecutionId);
    const nonTerminalSteps = stepExecutions.filter((step) => !isTerminalStatus(step.status));

    if (nonTerminalSteps.length === 0) {
      return;
    }

    const finishedAt = new Date().toISOString();
    await this.bulkUpsert(
      nonTerminalSteps.map((step) => ({
        id: step.id,
        status: ExecutionStatus.FAILED,
        error,
        finishedAt,
      }))
    );
  }

  public bulkUpsert(stepExecutions: Partial<EsWorkflowStepExecution>[]): Promise<void> {
    for (const stepExecution of stepExecutions) {
      if (!stepExecution.id) {
        throw new Error('Step execution ID is required for upsert');
      }

      const merged: EsWorkflowStepExecution = {
        ...(this.stepExecutions.get(stepExecution.id) || {}),
        ...(stepExecution as EsWorkflowStepExecution),
      };

      this.projectStoredIo?.(merged);
      if (this.discardOutputsAfterUpsert) {
        delete (merged as { output?: unknown }).output;
        delete (merged as { input?: unknown }).input;
      }
      this.stepExecutions.set(stepExecution.id, merged);
    }
    return Promise.resolve();
  }
}
