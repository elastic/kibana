/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import type { GuardRefusal } from './run_execution_guards';
import { runLoopIterationGuards } from './run_execution_guards';
import type { ExecutionGuard } from './types';

export interface LoopBoundaryGuard {
  /**
   * Runs the registered guards before the next iteration of a foreach or while step.
   * Returns the refusal when the loop must stop, undefined otherwise. Never called for test runs.
   */
  check(params: {
    execution: EsWorkflowExecution;
    stepId: string;
    loopType: 'foreach' | 'while';
    iteration: number;
  }): Promise<GuardRefusal | undefined>;
}

export const createLoopBoundaryGuard = ({
  getGuards,
  logger,
}: {
  getGuards: () => ExecutionGuard[];
  logger: Logger;
}): LoopBoundaryGuard => ({
  check: async ({ execution, stepId, loopType, iteration }) => {
    if (execution.isTestRun || execution.isEphemeral) {
      return undefined;
    }
    const guards = getGuards();
    if (guards.length === 0) {
      return undefined;
    }
    return runLoopIterationGuards({
      guards,
      logger,
      context: {
        workflowId: execution.workflowId,
        spaceId: execution.spaceId,
        triggeredBy: execution.triggeredBy ?? 'manual',
        executionId: execution.id,
        stepId,
        loopType,
        iteration,
        usage: execution.usage,
      },
    });
  },
});
