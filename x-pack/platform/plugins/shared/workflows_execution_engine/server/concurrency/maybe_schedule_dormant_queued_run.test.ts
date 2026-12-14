/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { type EsWorkflowExecution, ExecutionStatus } from '@kbn/workflows';

import { handleConcurrencyBlockedExecution } from './maybe_schedule_dormant_queued_run';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

describe('handleConcurrencyBlockedExecution', () => {
  const workflowExecutionId = 'child-execution-id';
  const parentWorkflowExecutionId = 'parent-execution-id';
  const spaceId = 'default';
  const request = {} as KibanaRequest;
  const logger = {
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const createExecution = (overrides: Partial<EsWorkflowExecution> = {}): EsWorkflowExecution =>
    ({
      id: workflowExecutionId,
      spaceId,
      workflowId: 'child-workflow-id',
      status: ExecutionStatus.FAILED,
      context: {
        parentWorkflowInvocation: 'sync',
        parentWorkflowExecutionId,
      },
      workflowDefinition: {
        settings: {
          concurrency: {
            strategy: 'queue',
          },
        },
      },
      ...overrides,
    }) as EsWorkflowExecution;

  const createDependencies = (execution: EsWorkflowExecution | null) => {
    const workflowExecutionRepository = {
      getWorkflowExecutionById: jest.fn().mockResolvedValue(execution),
      bulkUpdateWorkflowExecutions: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<WorkflowExecutionRepository>;
    const workflowTaskManager = {
      scheduleDormantQueuedRunTask: jest.fn().mockResolvedValue(undefined),
      hasActiveTaskForExecution: jest.fn().mockResolvedValue(false),
      promoteQueuedRunTask: jest.fn().mockResolvedValue(undefined),
      scheduleAndRunImmediateResume: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<WorkflowTaskManager>;
    const internalResumeWorkflowExecution = jest.fn().mockResolvedValue(undefined);

    return {
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resumes a sync parent when the blocked child execution is terminal', async () => {
    const execution = createExecution({ status: ExecutionStatus.FAILED });
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(execution);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(internalResumeWorkflowExecution).toHaveBeenCalledWith(
      parentWorkflowExecutionId,
      spaceId,
      undefined
    );
    expect(workflowTaskManager.scheduleDormantQueuedRunTask).not.toHaveBeenCalled();
  });

  it('schedules a dormant run for queued executions without resuming a parent', async () => {
    const execution = createExecution({
      status: ExecutionStatus.QUEUED,
    });
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(execution);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(workflowTaskManager.scheduleDormantQueuedRunTask).toHaveBeenCalledWith({
      workflowExecution: execution,
      request,
    });
    expect(workflowTaskManager.promoteQueuedRunTask).not.toHaveBeenCalled();
    expect(internalResumeWorkflowExecution).not.toHaveBeenCalled();
  });

  it('schedules and starts a dormant run when promotion already reached pending', async () => {
    const execution = createExecution({
      status: ExecutionStatus.PENDING,
      triggeredBy: 'alert',
    });
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(execution);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(workflowTaskManager.scheduleDormantQueuedRunTask).toHaveBeenCalledWith({
      workflowExecution: execution,
      request,
    });
    expect(workflowTaskManager.promoteQueuedRunTask).toHaveBeenCalledWith({
      executionId: workflowExecutionId,
      triggeredBy: 'alert',
    });
    expect(internalResumeWorkflowExecution).not.toHaveBeenCalled();
  });

  it('leaves a pending execution alone when its dormant task already exists', async () => {
    const execution = createExecution({ status: ExecutionStatus.PENDING });
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(execution);
    workflowTaskManager.hasActiveTaskForExecution.mockResolvedValue(true);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(workflowTaskManager.scheduleDormantQueuedRunTask).not.toHaveBeenCalled();
    expect(workflowTaskManager.promoteQueuedRunTask).not.toHaveBeenCalled();
  });

  // The dormant task is what expires a queued run at its queue-ttl and what the drainer starts.
  // Without it the run stays queued forever, so it must end now instead.
  describe('when the dormant run task cannot be scheduled', () => {
    const schedulingError = new Error('[0x3196F8/VALIDATION.REQUEST] Bad request');

    it.each([ExecutionStatus.QUEUED, ExecutionStatus.PENDING])(
      'fails a %s execution with the schedule error',
      async (status) => {
        const execution = createExecution({
          status,
          context: { parentWorkflowInvocation: 'async' },
        });
        const {
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
        } = createDependencies(execution);
        workflowTaskManager.scheduleDormantQueuedRunTask.mockRejectedValue(schedulingError);

        await handleConcurrencyBlockedExecution({
          workflowExecutionId,
          spaceId,
          request,
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
          logger,
        });

        expect(workflowExecutionRepository.bulkUpdateWorkflowExecutions).toHaveBeenCalledWith([
          expect.objectContaining({
            id: workflowExecutionId,
            status: ExecutionStatus.FAILED,
            error: { type: 'TaskScheduleError', message: schedulingError.message },
            finishedAt: expect.any(String),
          }),
        ]);
        expect(workflowTaskManager.promoteQueuedRunTask).not.toHaveBeenCalled();
      }
    );

    it('wakes the sync parent of the failed execution', async () => {
      const execution = createExecution({ status: ExecutionStatus.QUEUED });
      const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
        createDependencies(execution);
      workflowTaskManager.scheduleDormantQueuedRunTask.mockRejectedValue(schedulingError);

      await handleConcurrencyBlockedExecution({
        workflowExecutionId,
        spaceId,
        request,
        workflowExecutionRepository,
        workflowTaskManager,
        internalResumeWorkflowExecution,
        logger,
      });

      expect(internalResumeWorkflowExecution).toHaveBeenCalledWith(
        parentWorkflowExecutionId,
        spaceId,
        undefined
      );
    });

    it('does not wake the parent when the failed status could not be saved', async () => {
      const execution = createExecution({ status: ExecutionStatus.PENDING });
      const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
        createDependencies(execution);
      workflowTaskManager.scheduleDormantQueuedRunTask.mockRejectedValue(schedulingError);
      workflowExecutionRepository.bulkUpdateWorkflowExecutions.mockRejectedValue(
        new Error('es unavailable')
      );

      await handleConcurrencyBlockedExecution({
        workflowExecutionId,
        spaceId,
        request,
        workflowExecutionRepository,
        workflowTaskManager,
        internalResumeWorkflowExecution,
        logger,
      });

      expect(internalResumeWorkflowExecution).not.toHaveBeenCalled();
    });

    // A pending run holds a slot. Failing it frees the slot, but nothing else would start the
    // next queued run until another run in the group finishes or joins.
    describe('queue drain', () => {
      const nextQueuedId = 'next-queued-execution-id';

      const setUpQueuedNeighbour = (status: ExecutionStatus) => {
        const execution = createExecution({
          status,
          concurrencyGroupKey: 'group-a',
          context: { parentWorkflowInvocation: 'async' },
          workflowDefinition: {
            settings: { concurrency: { strategy: 'queue', max: 1 } },
          } as EsWorkflowExecution['workflowDefinition'],
        });
        const nextQueued = createExecution({
          id: nextQueuedId,
          status: ExecutionStatus.PENDING,
          triggeredBy: 'scheduled',
          context: {},
        });
        const deps = createDependencies(execution);
        Object.assign(deps.workflowExecutionRepository, {
          getWorkflowExecutionById: jest.fn(async (id: string) =>
            id === nextQueuedId ? nextQueued : execution
          ),
          countExecutionsByConcurrencyGroupAndStatuses: jest.fn().mockResolvedValue(0),
          getOldestQueuedExecutionIdByConcurrencyGroup: jest
            .fn()
            .mockResolvedValueOnce(nextQueuedId)
            .mockResolvedValue(null),
          tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
        });
        deps.workflowTaskManager.scheduleDormantQueuedRunTask.mockRejectedValue(schedulingError);
        return deps;
      };

      it('starts the next queued run after failing a pending execution', async () => {
        const {
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
        } = setUpQueuedNeighbour(ExecutionStatus.PENDING);

        await handleConcurrencyBlockedExecution({
          workflowExecutionId,
          spaceId,
          request,
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
          logger,
        });

        expect(workflowTaskManager.promoteQueuedRunTask).toHaveBeenCalledWith({
          executionId: nextQueuedId,
          triggeredBy: 'scheduled',
        });
      });

      it('does not drain when the failed status of a pending execution could not be saved', async () => {
        const {
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
        } = setUpQueuedNeighbour(ExecutionStatus.PENDING);
        workflowExecutionRepository.bulkUpdateWorkflowExecutions.mockRejectedValue(
          new Error('es unavailable')
        );

        await handleConcurrencyBlockedExecution({
          workflowExecutionId,
          spaceId,
          request,
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
          logger,
        });

        expect(workflowTaskManager.promoteQueuedRunTask).not.toHaveBeenCalled();
      });

      it('does not drain after failing a queued execution, which held no slot', async () => {
        const {
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
        } = setUpQueuedNeighbour(ExecutionStatus.QUEUED);

        await handleConcurrencyBlockedExecution({
          workflowExecutionId,
          spaceId,
          request,
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
          logger,
        });

        expect(
          workflowExecutionRepository.countExecutionsByConcurrencyGroupAndStatuses
        ).not.toHaveBeenCalled();
        expect(workflowTaskManager.promoteQueuedRunTask).not.toHaveBeenCalled();
      });
    });
  });

  it('does not resume when the terminal execution has no sync parent context', async () => {
    const execution = createExecution({
      status: ExecutionStatus.SKIPPED,
      context: {
        parentWorkflowInvocation: 'async',
        parentWorkflowExecutionId,
      },
    });
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(execution);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(internalResumeWorkflowExecution).not.toHaveBeenCalled();
    expect(workflowTaskManager.scheduleDormantQueuedRunTask).not.toHaveBeenCalled();
  });

  it('does nothing when the execution cannot be found', async () => {
    const { workflowExecutionRepository, workflowTaskManager, internalResumeWorkflowExecution } =
      createDependencies(null);

    await handleConcurrencyBlockedExecution({
      workflowExecutionId,
      spaceId,
      request,
      workflowExecutionRepository,
      workflowTaskManager,
      internalResumeWorkflowExecution,
      logger,
    });

    expect(internalResumeWorkflowExecution).not.toHaveBeenCalled();
    expect(workflowTaskManager.scheduleDormantQueuedRunTask).not.toHaveBeenCalled();
  });
});
