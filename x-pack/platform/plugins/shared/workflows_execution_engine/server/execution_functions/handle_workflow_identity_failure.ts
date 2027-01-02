/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { type EsWorkflowExecution, ExecutionStatus } from '@kbn/workflows';
import { completeStartFailureCleanup } from './complete_start_failure_cleanup';
import { finalizeWorkflowStartFailure } from './finalize_workflow_start_failure';
import type { WorkflowsExecutionEngineConfig } from '../config';
import { emitWorkflowStartFailureEvent } from '../lib/emit_workflow_start_failure_event';
import { getOwnerExecutionError } from '../lib/resolve_owner_request';
import { INITIATOR_CREDENTIAL_ERROR } from '../lib/resolve_resume_request';
import {
  getWorkflowIdentityFailure,
  toWorkflowIdentityTaskError,
} from '../lib/workflow_identity_task_error';
import type { WorkflowsMeteringService } from '../metering';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { isPermanentMintFailure } from '../service_account_execution';
import type {
  InternalResumeWorkflowExecution,
  WorkflowsExecutionEnginePluginStart,
} from '../types';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

export interface WorkflowExecutionParams {
  signal: AbortSignal;
  /** Only Task Manager callers can defer verification. Inline callers must finish the run. */
  canDeferIdentityVerification?: boolean;
  workflowRunId: string;
  spaceId: string;
  dependencies: ContextDependencies;
  logger: Logger;
  config: WorkflowsExecutionEngineConfig;
  fakeRequest: KibanaRequest;
  workflowsExecutionEngine: WorkflowsExecutionEnginePluginStart;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
  meteringService?: WorkflowsMeteringService;
}

export const ownerVerificationOptions = ({
  signal,
  logger,
  workflowRunId,
}: WorkflowExecutionParams) => ({
  signal,
  onError: (error: Error) =>
    logger.warn(
      `Owner verification for workflow execution ${workflowRunId} failed: ${error.message}`
    ),
});

/** Defer transient user verification or finalize an identity failure before entering execution. */
export const handleWorkflowIdentityFailure = async ({
  error,
  execution,
  ownerRun,
  initiatorRun = false,
  params,
}: {
  error: unknown;
  execution: EsWorkflowExecution;
  ownerRun: boolean;
  initiatorRun?: boolean;
  params: WorkflowExecutionParams;
}): Promise<{ retryIdentityVerification: true } | void> => {
  throwIfWorkflowTaskAborted(params.signal);
  const transientIdentityFailure = (ownerRun || initiatorRun) && !isPermanentMintFailure(error);
  if (transientIdentityFailure) {
    params.logger.warn(
      `Identity verification failed for workflow execution ${params.workflowRunId}: ${error instanceof Error ? error.message : 'unavailable'}`
    );
  }
  if (
    transientIdentityFailure &&
    params.canDeferIdentityVerification &&
    !execution.cancelRequested
  ) {
    return { retryIdentityVerification: true };
  }
  const executionError = ownerRun
    ? getOwnerExecutionError(error)
    : initiatorRun
      ? transientIdentityFailure
        ? {
            ...INITIATOR_CREDENTIAL_ERROR,
            message: 'Could not verify the workflow initiator credential.',
          }
        : INITIATOR_CREDENTIAL_ERROR
      : getWorkflowIdentityFailure(execution, error);

  if (!executionError) {
    throw error;
  }

  const failedExecution = await finalizeWorkflowStartFailure({
    ...params,
    error: executionError,
  });
  if (!failedExecution) {
    throw toWorkflowIdentityTaskError(error);
  }
  if (!ownerRun && !initiatorRun && failedExecution.status === ExecutionStatus.FAILED) {
    await emitWorkflowStartFailureEvent({
      execution: failedExecution,
      request: params.fakeRequest,
      emitEvent: params.workflowsExecutionEngine.triggerEvents.emitEvent,
      logger: params.logger,
      maxEventChainDepth: params.config.eventDriven.maxChainDepth,
    });
  }
  await completeStartFailureCleanup(failedExecution, {
    ...params,
    workflowTaskManager: new WorkflowTaskManager(params.dependencies.taskManager),
    cloudSetup: params.dependencies.cloudSetup,
  });
  // Another attempt after exhausting the budget would only find a terminal execution.
  if (transientIdentityFailure && params.canDeferIdentityVerification !== undefined) return;
  throw toWorkflowIdentityTaskError(error);
};
