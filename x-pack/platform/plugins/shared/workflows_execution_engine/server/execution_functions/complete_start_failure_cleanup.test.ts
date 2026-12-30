/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { type EsWorkflowExecution, ExecutionStatus } from '@kbn/workflows';
import { completeStartFailureCleanup } from './complete_start_failure_cleanup';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';

describe('completeStartFailureCleanup', () => {
  it('uses the finalized execution directly without re-fetching it from Elasticsearch', async () => {
    const logger = loggingSystemMock.createLogger();
    const getWorkflowExecutionById = jest.fn().mockRejectedValue(new Error('ES read timeout'));
    const updateWorkflowExecution = jest.fn().mockResolvedValue({});
    const workflowExecutionRepository = {
      getWorkflowExecutionById,
      updateWorkflowExecution,
    } as unknown as WorkflowExecutionRepository;

    const execution = {
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'wf-1',
      status: ExecutionStatus.FAILED,
      context: {
        serviceAccountFailureCleanupPending: true,
      },
    } as unknown as EsWorkflowExecution;

    await completeStartFailureCleanup(execution, {
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
      workflowExecutionRepository,
    });

    expect(getWorkflowExecutionById).not.toHaveBeenCalled();
    expect(updateWorkflowExecution).toHaveBeenCalledWith({
      id: 'exec-1',
      context: { serviceAccountFailureCleanupPending: false },
    });
  });

  it('skips cleanup when serviceAccountFailureCleanupPending is not set', async () => {
    const logger = loggingSystemMock.createLogger();
    const getWorkflowExecutionById = jest.fn();
    const updateWorkflowExecution = jest.fn();
    const workflowExecutionRepository = {
      getWorkflowExecutionById,
      updateWorkflowExecution,
    } as unknown as WorkflowExecutionRepository;

    const execution = {
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'wf-1',
      status: ExecutionStatus.FAILED,
      context: {},
    } as unknown as EsWorkflowExecution;

    await completeStartFailureCleanup(execution, {
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
      workflowExecutionRepository,
    });

    expect(getWorkflowExecutionById).not.toHaveBeenCalled();
    expect(updateWorkflowExecution).not.toHaveBeenCalled();
  });
});
