/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import {
  MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
  MISSING_EXECUTION_IDENTITY_MESSAGE,
} from './execution_identity';
import {
  buildTaskAttemptsExhaustedMessage,
  failExecutionMissingIdentity,
  markExecutionFailedTaskRecovery,
  markScheduledExecutionFailedAfterTaskError,
  resolveExhaustedWorkflowRunTask,
  resolveInterruptedWorkflowResumeTask,
  resolveInterruptedWorkflowRunTask,
  shouldFailOnWorkflowRunRetry,
  TASK_RECOVERY_ERROR_TYPE,
  taskRecoveryMessages,
} from './task_recovery';

jest.mock('../topics/publish_workflow_execution_finished', () => ({
  publishWorkflowExecutionFinished: jest.fn().mockResolvedValue(undefined),
}));
import type { WorkflowExecutionsDataClient } from '../repositories/data_access_layer';
import { WorkflowExecutionStorageStoppedError } from '../repositories/data_access_layer/implementations/workflow_execution_storage_stopped_error';
import {
  createMockGetExecutionsByIdsResponse,
  createMockStepDataClient,
  createMockWorkflowDataClient,
} from '../repositories/data_access_layer/mocks';

import { StepExecutionRepository } from '../repositories/step_execution_repository';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishWorkflowExecutionFinished } from '../topics/publish_workflow_execution_finished';

const createRecoveryTestHarness = () => {
  const workflowExecutionsDataClient = createMockWorkflowDataClient();
  const stepExecutionsDataClient = createMockStepDataClient();
  const repository = new WorkflowExecutionRepository(workflowExecutionsDataClient);
  const stepExecutionRepository = new StepExecutionRepository(stepExecutionsDataClient);
  jest.spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed').mockResolvedValue(undefined);
  workflowExecutionsDataClient.bulk.mockResolvedValue({
    errors: false,
    items: [{ id: 'mock-id', index: '.mock' }],
  });
  return { workflowExecutionsDataClient, repository, stepExecutionRepository };
};

const mockExecutionLookup = (
  workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>,
  execution: EsWorkflowExecution | null
) => {
  workflowExecutionsDataClient.getByIds.mockResolvedValue(
    createMockGetExecutionsByIdsResponse(execution ? [execution] : [])
  );
};

const expectFailedWorkflowUpdate = (
  workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>,
  id: string,
  error: { type: string; message: string }
) => {
  expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [
        expect.objectContaining({
          operation: 'update',
          document: expect.objectContaining({
            id,
            status: ExecutionStatus.FAILED,
            error,
            finishedAt: expect.any(String),
          }),
        }),
      ],
    })
  );
};

describe('markExecutionFailedTaskRecovery', () => {
  beforeEach(() => {
    jest.mocked(publishWorkflowExecutionFinished).mockClear();
  });

  it('publishes the failed execution after the write', async () => {
    const { repository, stepExecutionRepository } = createRecoveryTestHarness();
    const source = {
      id: 'exec-1',
      workflowId: 'wf-1',
      spaceId: 'default',
      status: ExecutionStatus.RUNNING,
      isTestRun: false,
      triggeredBy: 'scheduled',
    } as EsWorkflowExecution;

    await markExecutionFailedTaskRecovery(
      repository,
      stepExecutionRepository,
      source.id,
      { message: taskRecoveryMessages.workflowRunInterrupted },
      {},
      source
    );

    expect(publishWorkflowExecutionFinished).toHaveBeenCalledTimes(1);
    expect(publishWorkflowExecutionFinished).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: 'exec-1',
        workflowId: 'wf-1',
        spaceId: 'default',
        status: 'failed',
        isTestRun: false,
        triggeredBy: 'scheduled',
        errorType: TASK_RECOVERY_ERROR_TYPE,
        finishedAt: expect.any(String),
      })
    );
  });

  it('does not publish when the execution was already terminal', async () => {
    const { workflowExecutionsDataClient, repository, stepExecutionRepository } =
      createRecoveryTestHarness();
    const source = {
      id: 'exec-1',
      workflowId: 'wf-1',
      spaceId: 'default',
      status: ExecutionStatus.FAILED,
      isTestRun: false,
      finishedAt: '2026-01-01T00:00:00.000Z',
    } as EsWorkflowExecution;

    await markExecutionFailedTaskRecovery(
      repository,
      stepExecutionRepository,
      source.id,
      { message: taskRecoveryMessages.workflowRunInterrupted },
      {},
      source
    );

    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalled();
    expect(publishWorkflowExecutionFinished).not.toHaveBeenCalled();
  });

  it.each([
    { status: ExecutionStatus.PENDING, releases: true },
    { status: ExecutionStatus.RUNNING, releases: false },
  ])('frees the quota only if the run never started ($status)', async ({ status, releases }) => {
    const { workflowExecutionsDataClient, repository, stepExecutionRepository } =
      createRecoveryTestHarness();

    await markExecutionFailedTaskRecovery(
      repository,
      stepExecutionRepository,
      'exec-1',
      { message: taskRecoveryMessages.scheduledStale },
      {},
      { id: 'exec-1', status, quotaKey: 'scheduled' }
    );

    const [{ items, refresh }] = workflowExecutionsDataClient.bulk.mock.calls[0];
    expect(items[0]?.document?.quotaKey).toBe(releases ? null : undefined);
    expect(refresh).toBe(releases ? 'wait_for' : false);
  });
});

describe('shouldFailOnWorkflowRunRetry', () => {
  const base = (status: ExecutionStatus): EsWorkflowExecution =>
    ({
      id: 'e1',
      spaceId: 'default',
      workflowId: 'w1',
      status,
    }) as EsWorkflowExecution;

  it('returns false when terminal', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.FAILED))).toBe(false);
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.COMPLETED))).toBe(false);
  });

  it('returns false for waiting_for_input', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.WAITING_FOR_INPUT))).toBe(false);
  });

  it('returns false for waiting_for_child', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.WAITING_FOR_CHILD))).toBe(false);
  });

  it('returns false for queued concurrency backlog', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.QUEUED))).toBe(false);
  });

  it('returns true for running', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.RUNNING))).toBe(true);
  });

  it('returns true for other non-terminal in-progress statuses (e.g. pending, waiting)', () => {
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.PENDING))).toBe(true);
    expect(shouldFailOnWorkflowRunRetry(base(ExecutionStatus.WAITING))).toBe(true);
  });
});

describe('resolveInterruptedWorkflowRunTask', () => {
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let repository: WorkflowExecutionRepository;
  let stepExecutionRepository: StepExecutionRepository;
  const logger = loggingSystemMock.create().get();

  beforeEach(() => {
    ({ workflowExecutionsDataClient, repository, stepExecutionRepository } =
      createRecoveryTestHarness());
  });

  it('returns run_workflow when attempts is 1', async () => {
    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 1,
        logger,
      })
    ).resolves.toEqual({ action: 'run_workflow' });
    expect(workflowExecutionsDataClient.getByIds).not.toHaveBeenCalled();
  });

  it('marks failed and completes task when retrying a running execution', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.RUNNING,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'task_complete',
        reason: 'interrupted',
        execution: expect.objectContaining({
          id: 'x',
          status: ExecutionStatus.FAILED,
        }),
      })
    );

    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'x', {
      type: TASK_RECOVERY_ERROR_TYPE,
      message: taskRecoveryMessages.workflowRunInterrupted,
    });
  });

  it('returns run_workflow when execution is missing on retry and logs a warning', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, null);
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'missing-id',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({ action: 'run_workflow' });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('no execution document for missing-id')
    );
    warnSpy.mockRestore();
  });

  it('returns task_complete without update when execution is terminal on retry', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.FAILED,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'task_complete',
        reason: 'noop',
        execution: expect.objectContaining({ status: ExecutionStatus.FAILED }),
      })
    );

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('returns task_complete without update when execution is waiting_for_input on retry', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    } as EsWorkflowExecution);
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'task_complete',
        reason: 'noop',
        execution: expect.objectContaining({ status: ExecutionStatus.WAITING_FOR_INPUT }),
      })
    );

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('waiting_for_input'));
    warnSpy.mockRestore();
  });

  it('returns task_complete without update when execution is waiting_for_child on retry', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING_FOR_CHILD,
    } as EsWorkflowExecution);
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'task_complete',
        reason: 'noop',
        execution: expect.objectContaining({ status: ExecutionStatus.WAITING_FOR_CHILD }),
      })
    );

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('waiting_for_child'));
    warnSpy.mockRestore();
  });

  it('marks failed when retrying a pending execution (stuck before run advances state)', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowRunTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual(
      expect.objectContaining({
        action: 'task_complete',
        reason: 'interrupted',
      })
    );

    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalled();
  });
});

describe('resolveInterruptedWorkflowResumeTask', () => {
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let repository: WorkflowExecutionRepository;
  let stepExecutionRepository: StepExecutionRepository;
  const logger = loggingSystemMock.create().get();

  beforeEach(() => {
    ({ workflowExecutionsDataClient, repository, stepExecutionRepository } =
      createRecoveryTestHarness());
  });

  it('returns resume_workflow when attempts is 1', async () => {
    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 1,
        logger,
      })
    ).resolves.toEqual({ action: 'resume_workflow' });
    expect(workflowExecutionsDataClient.getByIds).not.toHaveBeenCalled();
  });

  it('marks failed and completes task when retrying a running execution', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.RUNNING,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({
      action: 'task_complete',
      reason: 'interrupted',
      execution: expect.objectContaining({
        id: 'x',
        status: ExecutionStatus.FAILED,
      }),
    });

    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'x', {
      type: TASK_RECOVERY_ERROR_TYPE,
      message: taskRecoveryMessages.workflowResumeInterrupted,
    });
  });

  it('returns resume_workflow when execution is missing on retry and logs a warning', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, null);
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'missing-id',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({ action: 'resume_workflow' });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('no execution document for missing-id')
    );
    warnSpy.mockRestore();
  });

  it('returns resume_workflow when still waiting_for_input so handler can retry', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING_FOR_INPUT,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({ action: 'resume_workflow' });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('returns resume_workflow when still waiting_for_child so handler can retry', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING_FOR_CHILD,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({ action: 'resume_workflow' });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('returns task_complete when execution is already terminal', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.COMPLETED,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({
      action: 'task_complete',
      reason: 'noop',
      execution: expect.objectContaining({
        id: 'x',
        status: ExecutionStatus.COMPLETED,
      }),
    });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('returns task_complete without update when execution is failed (terminal)', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'x',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.FAILED,
    } as EsWorkflowExecution);

    await expect(
      resolveInterruptedWorkflowResumeTask({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'x',
        spaceId: 'default',
        taskAttempts: 2,
        logger,
      })
    ).resolves.toEqual({
      action: 'task_complete',
      reason: 'noop',
      execution: expect.objectContaining({
        id: 'x',
        status: ExecutionStatus.FAILED,
      }),
    });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });
});

describe('resolveExhaustedWorkflowRunTask', () => {
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let repository: WorkflowExecutionRepository;
  let stepExecutionRepository: StepExecutionRepository;
  const logger = loggingSystemMock.create().get();

  beforeEach(() => {
    ({ workflowExecutionsDataClient, repository, stepExecutionRepository } =
      createRecoveryTestHarness());
    jest.spyOn(logger, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does nothing when taskAttempts is below maxAttempts', async () => {
    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 2,
      maxAttempts: 3,
      error: new Error('ignored'),
      logger,
    });

    expect(workflowExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('marks FAILED with TaskAttemptsExhaustedError on last attempt when execution is non-terminal', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'run-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.RUNNING,
    } as EsWorkflowExecution);

    const thrown = new Error('handler blew up');

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: thrown,
      logger,
    });

    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'run-1', {
      type: 'TaskAttemptsExhaustedError',
      message: buildTaskAttemptsExhaustedMessage(thrown.message),
    });
  });

  it('does not update when execution is already terminal on last attempt', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'run-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.COMPLETED,
    } as EsWorkflowExecution);

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: new Error('handler blew up'),
      logger,
    });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('does not update when execution document is missing on last attempt', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, null);

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: new Error('handler blew up'),
      logger,
    });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs error when getWorkflowExecutionById fails with a non-404 error on last attempt', async () => {
    workflowExecutionsDataClient.getByIds.mockRejectedValueOnce(new Error('Internal Server Error'));

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: new Error('handler blew up'),
      logger,
    });

    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to mark workflow execution run-1 as FAILED')
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Internal Server Error'));
  });

  it('logs a warning, not an error, when execution storage stopped on the last attempt', async () => {
    jest.mocked(logger.error).mockClear();
    jest.mocked(logger.warn).mockClear();
    workflowExecutionsDataClient.getByIds.mockRejectedValueOnce(
      new WorkflowExecutionStorageStoppedError()
    );

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: new WorkflowExecutionStorageStoppedError(),
      logger,
    });

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'Could not mark workflow execution run-1 as FAILED: execution storage stopped during shutdown'
      )
    );
  });

  it('logs error when marking FAILED throws on last attempt', async () => {
    mockExecutionLookup(workflowExecutionsDataClient, {
      id: 'run-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.RUNNING,
    } as EsWorkflowExecution);
    workflowExecutionsDataClient.bulk.mockRejectedValueOnce(new Error('update rejected'));

    await resolveExhaustedWorkflowRunTask({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'run-1',
      spaceId: 'default',
      taskAttempts: 3,
      maxAttempts: 3,
      error: new Error('handler blew up'),
      logger,
    });

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to mark workflow execution run-1 as FAILED')
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('update rejected'));
  });
});

describe('markScheduledExecutionFailedAfterTaskError', () => {
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let repository: WorkflowExecutionRepository;
  let stepExecutionRepository: StepExecutionRepository;
  const logger = loggingSystemMock.create().get();

  beforeEach(() => {
    workflowExecutionsDataClient = createMockWorkflowDataClient();
    const stepExecutionsDataClient = createMockStepDataClient();
    repository = new WorkflowExecutionRepository(workflowExecutionsDataClient);
    stepExecutionRepository = new StepExecutionRepository(stepExecutionsDataClient);
    jest.spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed').mockResolvedValue(undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
    jest.spyOn(logger, 'error').mockImplementation(() => {});
    workflowExecutionsDataClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ id: 'mock-id', index: '.mock' }],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('marks a non-terminal execution FAILED with refresh wait_for', async () => {
    workflowExecutionsDataClient.getByIds.mockResolvedValue(
      createMockGetExecutionsByIdsResponse([
        {
          id: 'sched-1',
          spaceId: 'default',
          workflowId: 'w',
          status: ExecutionStatus.PENDING,
        } as EsWorkflowExecution,
      ])
    );

    await markScheduledExecutionFailedAfterTaskError({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'sched-1',
      spaceId: 'default',
      logger,
    });

    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            operation: 'update',
            document: expect.objectContaining({
              id: 'sched-1',
              status: ExecutionStatus.FAILED,
              error: {
                type: TASK_RECOVERY_ERROR_TYPE,
                message: taskRecoveryMessages.scheduledRunFailedAfterCreate,
              },
            }),
          }),
        ],
        refresh: 'wait_for',
      })
    );
    expect(stepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Marked workflow execution sched-1 FAILED after scheduled task error')
    );
  });

  it('leaves already-terminal and waiting_for_input executions untouched', async () => {
    for (const status of [ExecutionStatus.SKIPPED, ExecutionStatus.WAITING_FOR_INPUT]) {
      workflowExecutionsDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          {
            id: 'sched-1',
            spaceId: 'default',
            workflowId: 'w',
            status,
          } as EsWorkflowExecution,
        ])
      );

      await markScheduledExecutionFailedAfterTaskError({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'sched-1',
        spaceId: 'default',
        logger,
      });

      expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
      expect(stepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
      jest.clearAllMocks();
      jest.spyOn(logger, 'warn').mockImplementation(() => {});
      jest.spyOn(logger, 'error').mockImplementation(() => {});
      jest
        .spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed')
        .mockResolvedValue(undefined);
    }
  });

  it('swallows mark-failed errors and logs without throwing', async () => {
    workflowExecutionsDataClient.getByIds.mockResolvedValue(
      createMockGetExecutionsByIdsResponse([
        {
          id: 'sched-1',
          spaceId: 'default',
          workflowId: 'w',
          status: ExecutionStatus.PENDING,
        } as EsWorkflowExecution,
      ])
    );
    workflowExecutionsDataClient.bulk.mockRejectedValueOnce(new Error('update rejected'));

    await expect(
      markScheduledExecutionFailedAfterTaskError({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'sched-1',
        spaceId: 'default',
        logger,
      })
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(
        'Failed to mark scheduled workflow execution sched-1 as FAILED after task error'
      )
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('update rejected'));
  });

  it('logs a warning, not an error, when execution storage stopped during shutdown', async () => {
    // The logger is shared across tests in this block; drop calls from earlier tests.
    jest.mocked(logger.error).mockClear();
    jest.mocked(logger.warn).mockClear();
    workflowExecutionsDataClient.getByIds.mockRejectedValueOnce(
      new WorkflowExecutionStorageStoppedError()
    );

    await markScheduledExecutionFailedAfterTaskError({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'sched-1',
      spaceId: 'default',
      logger,
    });

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'Could not mark scheduled workflow execution sched-1 as FAILED: execution storage stopped during shutdown'
      )
    );
  });
});

describe('failExecutionMissingIdentity', () => {
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let stepExecutionsDataClient: jest.Mocked<ReturnType<typeof createMockStepDataClient>>;
  let repository: WorkflowExecutionRepository;
  let stepExecutionRepository: StepExecutionRepository;
  const logger = loggingSystemMock.create().get();

  const mockVersionedExecutionLookup = (execution: EsWorkflowExecution | null) => {
    workflowExecutionsDataClient.getByIds.mockResolvedValue({
      items: execution
        ? [{ document: execution, index: '.workflows-executions', seqNo: 1, primaryTerm: 1 }]
        : [],
      missing: [],
    });
  };

  beforeEach(() => {
    workflowExecutionsDataClient = createMockWorkflowDataClient();
    stepExecutionsDataClient = createMockStepDataClient();
    repository = new WorkflowExecutionRepository(workflowExecutionsDataClient);
    stepExecutionRepository = new StepExecutionRepository(stepExecutionsDataClient);
    jest.spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed').mockResolvedValue(undefined);
    jest
      .spyOn(stepExecutionRepository, 'getStepExecutionsByWorkflowExecution')
      .mockResolvedValue([]);
    jest.spyOn(stepExecutionRepository, 'bulkUpsert').mockResolvedValue(undefined);
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
    jest.spyOn(logger, 'error').mockImplementation(() => {});
    workflowExecutionsDataClient.bulk.mockResolvedValue({
      errors: false,
      items: [{ id: 'mock-id', index: '.mock' }],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('marks a pending execution FAILED with the missing-identity message and sets cleanup flag', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
    } as EsWorkflowExecution);

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expect(result).toEqual(
      expect.objectContaining({
        id: 'exec-1',
        status: ExecutionStatus.FAILED,
        context: expect.objectContaining({ serviceAccountFailureCleanupPending: true }),
      })
    );
    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'exec-1', {
      type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
      message: MISSING_EXECUTION_IDENTITY_MESSAGE,
    });
    expect(stepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `Marked workflow execution exec-1 FAILED: ${MISSING_EXECUTION_IDENTITY_MESSAGE}`
      )
    );
  });

  it('resolves a pending cancellation to CANCELLED instead of FAILED', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
      cancelRequested: true,
      cancellationReason: 'Stopped by user',
    } as EsWorkflowExecution);

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expect(result).toEqual(
      expect.objectContaining({
        id: 'exec-1',
        status: ExecutionStatus.CANCELLED,
        context: expect.objectContaining({ serviceAccountFailureCleanupPending: true }),
      })
    );
    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            operation: 'update',
            document: expect.objectContaining({
              id: 'exec-1',
              status: ExecutionStatus.CANCELLED,
            }),
          }),
        ],
      })
    );
    expect(stepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
    expect(stepExecutionRepository.bulkUpsert).toHaveBeenCalled();
  });

  it('fails an Initiator continuation when its retained task has no credential', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING,
      workflowDefinition: { settings: { run_as: 'initiator' } },
      effectiveIdentity: { type: 'user', mode: 'initiator', username: 'alice', realm: 'native' },
    } as EsWorkflowExecution);

    await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'exec-1', {
      type: 'InitiatorExecutionError',
      message: 'The workflow initiator credential is missing or invalid.',
    });
  });

  it('reports the unsupported mode when a keyless execution is claimed after rollback', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.WAITING,
      effectiveIdentity: { type: 'user', mode: 'owner', username: 'alice', realm: 'native' },
    } as EsWorkflowExecution);

    await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'exec-1', {
      type: 'UnsupportedRunAsModeError',
      message: "Run as owner isn't supported on this path yet.",
    });
  });

  it('leaves already-terminal executions untouched', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.COMPLETED,
    } as EsWorkflowExecution);

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expect(result?.status).toBe(ExecutionStatus.COMPLETED);
    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    expect(stepExecutionRepository.markNonTerminalStepsFailed).not.toHaveBeenCalled();
  });

  it('propagates transient persistence failures so Task Manager can retry', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
    } as EsWorkflowExecution);
    workflowExecutionsDataClient.bulk.mockRejectedValueOnce(new Error('update rejected'));

    await expect(
      failExecutionMissingIdentity({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'exec-1',
        spaceId: 'default',
        logger,
      })
    ).rejects.toThrow('update rejected');
  });

  it('releases trigger quota when a pending execution fails with missing identity', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
      quotaKey: 'manual:1d',
    } as EsWorkflowExecution);

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expect(result?.quotaKey).toBeNull();
    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            document: expect.objectContaining({
              id: 'exec-1',
              status: ExecutionStatus.FAILED,
              quotaKey: null,
            }),
          }),
        ],
        refresh: 'wait_for',
      })
    );
  });

  it('keeps trigger quota consumed when a running execution fails with missing identity', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.RUNNING,
      quotaKey: 'manual:1d',
    } as EsWorkflowExecution);

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
    });

    expect(result?.quotaKey).toBe('manual:1d');
    const [bulkCall] = workflowExecutionsDataClient.bulk.mock.calls;
    expect(bulkCall[0].items[0].document).not.toHaveProperty('quotaKey');
  });

  it('propagates step-storage failures before the final attempt so Task Manager retries', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
      quotaKey: 'manual',
    } as EsWorkflowExecution);
    jest
      .spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed')
      .mockRejectedValueOnce(new Error('step storage unavailable'));

    await expect(
      failExecutionMissingIdentity({
        workflowExecutionRepository: repository,
        stepExecutionRepository,
        workflowRunId: 'exec-1',
        spaceId: 'default',
        logger,
        bestEffortStepCleanup: false,
      })
    ).rejects.toThrow('step storage unavailable');
    expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
  });

  it('still marks FAILED and releases pending quota on the final attempt when step storage fails', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
      quotaKey: 'manual',
    } as EsWorkflowExecution);
    jest
      .spyOn(stepExecutionRepository, 'markNonTerminalStepsFailed')
      .mockRejectedValueOnce(new Error('step storage unavailable'));

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
      bestEffortStepCleanup: true,
    });

    expect(result).toEqual(
      expect.objectContaining({
        id: 'exec-1',
        status: ExecutionStatus.FAILED,
        quotaKey: null,
        context: expect.objectContaining({ serviceAccountFailureCleanupPending: true }),
      })
    );
    expectFailedWorkflowUpdate(workflowExecutionsDataClient, 'exec-1', {
      type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
      message: MISSING_EXECUTION_IDENTITY_MESSAGE,
    });
    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            document: expect.objectContaining({
              id: 'exec-1',
              status: ExecutionStatus.FAILED,
              quotaKey: null,
            }),
          }),
        ],
        refresh: 'wait_for',
      })
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Step cleanup failed on final attempt')
    );
  });

  it('preserves cancellation and releases pending quota on the final attempt when step cancellation fails', async () => {
    mockVersionedExecutionLookup({
      id: 'exec-1',
      spaceId: 'default',
      workflowId: 'w',
      status: ExecutionStatus.PENDING,
      quotaKey: 'manual',
      cancelRequested: true,
      cancellationReason: 'Stopped by user',
    } as EsWorkflowExecution);
    jest
      .spyOn(stepExecutionRepository, 'getStepExecutionsByWorkflowExecution')
      .mockRejectedValueOnce(new Error('step storage unavailable'));

    const result = await failExecutionMissingIdentity({
      workflowExecutionRepository: repository,
      stepExecutionRepository,
      workflowRunId: 'exec-1',
      spaceId: 'default',
      logger,
      bestEffortStepCleanup: true,
    });

    expect(result).toEqual(
      expect.objectContaining({
        id: 'exec-1',
        status: ExecutionStatus.CANCELLED,
        quotaKey: null,
        context: expect.objectContaining({ serviceAccountFailureCleanupPending: true }),
      })
    );
    expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            document: expect.objectContaining({
              id: 'exec-1',
              status: ExecutionStatus.CANCELLED,
              quotaKey: null,
            }),
          }),
        ],
        refresh: 'wait_for',
      })
    );
  });
});
