/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { LockAcquisitionError } from '@kbn/lock-manager';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { ExecutionStatus } from '@kbn/workflows';
import {
  type ConcurrencyGroupLock,
  setConcurrencyGroupLock,
  withConcurrencyGroupLock,
} from './concurrency_group_lock';
import {
  drainConcurrencyQueueSlots,
  drainQueuedConcurrencyGroups,
  isRecoverablePromoteRunSoonError,
  maybeDrainConcurrencyQueueAfterTerminal,
  maybeDrainConcurrencyQueueBeforeEnqueue,
  requestConcurrencyQueueDrain,
} from './concurrency_queue_drainer';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

describe('isRecoverablePromoteRunSoonError', () => {
  it('returns true for known infrastructure blips', () => {
    expect(
      isRecoverablePromoteRunSoonError(
        SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('ES unavailable'))
      )
    ).toBe(true);
    expect(
      isRecoverablePromoteRunSoonError(
        SavedObjectsErrorHelpers.createTooManyRequestsError('task', 'workflow:exec-1:manual')
      )
    ).toBe(true);
    expect(isRecoverablePromoteRunSoonError(429)).toBe(true);
    expect(isRecoverablePromoteRunSoonError({ statusCode: 503 })).toBe(true);
  });

  it('does not treat task-not-found as recoverable (re-queue poison pill)', () => {
    // Real Task Manager / SO shape from:
    // "Saved object [task/workflow:{id}:scheduled] not found"
    const taskId = 'workflow:04e6e2a6-0000-4000-8000-000000000001:scheduled';
    const soNotFound = SavedObjectsErrorHelpers.createGenericNotFoundError('task', taskId);

    expect(SavedObjectsErrorHelpers.isNotFoundError(soNotFound)).toBe(true);
    expect(soNotFound.message).toContain(`Saved object [task/${taskId}] not found`);
    expect(isRecoverablePromoteRunSoonError(soNotFound)).toBe(false);

    // Plain Error with the same message must also stay unrecoverable.
    expect(
      isRecoverablePromoteRunSoonError(new Error(`Saved object [task/${taskId}] not found`))
    ).toBe(false);
  });

  it('returns false for unknown errors', () => {
    expect(isRecoverablePromoteRunSoonError(new Error('unexpected boom'))).toBe(false);
    expect(isRecoverablePromoteRunSoonError(500)).toBe(false);
    expect(isRecoverablePromoteRunSoonError({ statusCode: 404 })).toBe(false);
  });
});

describe('drainConcurrencyQueueSlots', () => {
  const runSoonMock = jest.fn().mockResolvedValue(undefined);
  const promoteQueuedRunTask = jest.fn().mockImplementation(async () => {
    runSoonMock();
  });
  const workflowTaskManager = {
    promoteQueuedRunTask,
  } as unknown as WorkflowTaskManager;

  const baseParams = {
    workflowTaskManager,
    logger: { debug: jest.fn(), warn: jest.fn() } as unknown as Logger,
    spaceId: 'default',
    concurrencyGroupKey: 'g1',
    concurrencySettings: { key: 'g1', strategy: 'queue' as const, max: 1 },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('promotes at most one queued execution per drain when max is 1', async () => {
    const countMock = jest.fn().mockResolvedValueOnce(0).mockResolvedValue(1);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: countMock,
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(1);
    expect(promoteQueuedRunTask).toHaveBeenCalledWith({
      executionId: 'exec-queued-1',
      triggeredBy: 'manual',
    });
    expect(countMock).toHaveBeenCalledTimes(2);
  });

  it('forces a refresh for the promotion while others want the group', async () => {
    const promoteMock = jest.fn().mockResolvedValue(true);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: promoteMock,
      getWorkflowExecutionById: jest.fn().mockResolvedValue(null),
    } as unknown as WorkflowExecutionRepository;

    await withConcurrencyGroupLock(
      { withLock: (_lockId, callback) => callback() },
      'default',
      'g1',
      () => drainConcurrencyQueueSlots({ ...baseParams, workflowExecutionRepository }),
      { contended: true }
    );

    expect(promoteMock).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
  });

  it('promotes twice in one drain when max is 2 and slot count stays below max', async () => {
    const countMock = jest
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1)
      .mockResolvedValue(2);
    const oldestMock = jest
      .fn()
      .mockResolvedValueOnce('exec-q1')
      .mockResolvedValueOnce('exec-q2')
      .mockResolvedValue(null);
    const promoteMock = jest.fn().mockResolvedValue(true);
    const getByIdMock = jest.fn().mockImplementation((_id: string) =>
      Promise.resolve({
        id: _id,
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      })
    );

    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: countMock,
      getOldestQueuedExecutionIdByConcurrencyGroup: oldestMock,
      tryCasPromoteQueuedWorkflowExecutionToPending: promoteMock,
      getWorkflowExecutionById: getByIdMock,
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
      concurrencySettings: { key: 'g1', strategy: 'queue', max: 2 },
    });

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(2);
  });

  it('retries runSoon after a short delay when the dormant task is not ready yet', async () => {
    jest.useFakeTimers();
    promoteQueuedRunTask
      .mockRejectedValueOnce(new Error('task not found'))
      .mockRejectedValueOnce(new Error('task not found'))
      .mockResolvedValueOnce(undefined);

    const updateMock = jest.fn().mockResolvedValue(undefined);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    const drainPromise = drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    await jest.advanceTimersByTimeAsync(500);
    await drainPromise;

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(3);
    expect(updateMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.QUEUED }),
      expect.anything()
    );
    jest.useRealTimers();
  });

  it('marks corrupt promoted docs as skipped and continues draining', async () => {
    const countMock = jest
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const oldestMock = jest
      .fn()
      .mockResolvedValueOnce('exec-corrupt')
      .mockResolvedValueOnce('exec-valid')
      .mockResolvedValue(null);
    const updateMock = jest.fn().mockResolvedValue(undefined);
    const getByIdMock = jest
      .fn()
      .mockImplementation(async (id: string) =>
        id === 'exec-corrupt'
          ? { status: ExecutionStatus.PENDING, spaceId: undefined }
          : { id, spaceId: 'default', triggeredBy: 'manual', status: ExecutionStatus.PENDING }
      );

    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: countMock,
      getOldestQueuedExecutionIdByConcurrencyGroup: oldestMock,
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: getByIdMock,
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
      concurrencySettings: { key: 'g1', strategy: 'queue', max: 2 },
    });

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'exec-corrupt',
        status: ExecutionStatus.SKIPPED,
        cancellationReason: expect.stringContaining('missing id or spaceId'),
      }),
      { refresh: 'wait_for' }
    );
    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(1);
    expect(promoteQueuedRunTask).toHaveBeenCalledWith({
      executionId: 'exec-valid',
      triggeredBy: 'manual',
    });
  });

  describe('when the oldest queued run outlived its queue-ttl', () => {
    const createExpiredHeadRepository = () => {
      const statuses = new Map([
        ['exec-expired', ExecutionStatus.QUEUED],
        ['exec-valid', ExecutionStatus.QUEUED],
      ]);
      const createdAt = new Date(Date.now() - 10 * 60_000).toISOString();
      const updateMock = jest.fn(
        async ({ id, status }: { id: string; status: ExecutionStatus }) => {
          statuses.set(id, status);
        }
      );
      const workflowExecutionRepository = {
        countExecutionsByConcurrencyGroupAndStatuses: jest.fn(
          async () =>
            [...statuses.values()].filter((status) => status === ExecutionStatus.PENDING).length
        ),
        getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn(
          async (_key: string, _spaceId: string, excludedIds: string[] = []) =>
            [...statuses].find(
              ([id, status]) => status === ExecutionStatus.QUEUED && !excludedIds.includes(id)
            )?.[0] ?? null
        ),
        tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn(
          async ({ workflowExecutionId }: { workflowExecutionId: string }) => {
            statuses.set(workflowExecutionId, ExecutionStatus.PENDING);
            return true;
          }
        ),
        getWorkflowExecutionById: jest.fn(async (id: string) => ({
          id,
          spaceId: 'default',
          triggeredBy: 'manual',
          status: statuses.get(id),
          createdAt,
          workflowDefinition: {
            settings: {
              concurrency: { 'queue-ttl': id === 'exec-expired' ? '5m' : '1h' },
            },
          },
        })),
        updateWorkflowExecution: updateMock,
      } as unknown as WorkflowExecutionRepository;
      return { statuses, workflowExecutionRepository };
    };

    it('runs its expiry task instead of promoting it and promotes the next run', async () => {
      const { statuses, workflowExecutionRepository } = createExpiredHeadRepository();
      promoteQueuedRunTask.mockResolvedValue(undefined);

      await drainConcurrencyQueueSlots({ ...baseParams, workflowExecutionRepository });

      // Still queued: the expiry task skips it and wakes its sync parent.
      expect(Object.fromEntries(statuses)).toEqual({
        'exec-expired': ExecutionStatus.QUEUED,
        'exec-valid': ExecutionStatus.PENDING,
      });
      expect(promoteQueuedRunTask.mock.calls).toEqual([
        [{ executionId: 'exec-expired', triggeredBy: 'manual' }],
        [{ executionId: 'exec-valid', triggeredBy: 'manual' }],
      ]);
    });

    it('leaves it queued for its task when that task cannot be reached right now', async () => {
      jest.useFakeTimers();
      const { statuses, workflowExecutionRepository } = createExpiredHeadRepository();
      promoteQueuedRunTask.mockImplementation(async ({ executionId }: { executionId: string }) => {
        if (executionId === 'exec-expired') {
          throw SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('ES unavailable'));
        }
      });

      const drainPromise = drainConcurrencyQueueSlots({
        ...baseParams,
        workflowExecutionRepository,
      });
      await jest.advanceTimersByTimeAsync(2_000);
      await drainPromise;

      expect(Object.fromEntries(statuses)).toEqual({
        'exec-expired': ExecutionStatus.QUEUED,
        'exec-valid': ExecutionStatus.PENDING,
      });
    });

    it('skips it itself when it has no expiry task, without promoting it', async () => {
      jest.useFakeTimers();
      const { statuses, workflowExecutionRepository } = createExpiredHeadRepository();
      promoteQueuedRunTask.mockImplementation(async ({ executionId }: { executionId: string }) => {
        if (executionId === 'exec-expired') {
          throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', executionId);
        }
      });

      const drainPromise = drainConcurrencyQueueSlots({
        ...baseParams,
        workflowExecutionRepository,
      });
      await jest.advanceTimersByTimeAsync(2_000);
      await drainPromise;

      expect(Object.fromEntries(statuses)).toEqual({
        'exec-expired': ExecutionStatus.SKIPPED,
        'exec-valid': ExecutionStatus.PENDING,
      });
      // One attempt: retrying would only hold the group lock longer before the same skip.
      expect(
        promoteQueuedRunTask.mock.calls.filter(
          ([{ executionId }]) => executionId === 'exec-expired'
        )
      ).toHaveLength(1);
    });

    it('leaves it to its task when that task is already running', async () => {
      const { statuses, workflowExecutionRepository } = createExpiredHeadRepository();
      promoteQueuedRunTask.mockImplementation(async ({ executionId }: { executionId: string }) => {
        if (executionId === 'exec-expired') {
          throw new TaskAlreadyRunningError(executionId);
        }
      });

      await drainConcurrencyQueueSlots({ ...baseParams, workflowExecutionRepository });

      expect(Object.fromEntries(statuses)).toEqual({
        'exec-expired': ExecutionStatus.QUEUED,
        'exec-valid': ExecutionStatus.PENDING,
      });
    });
  });

  it('looks past a run that search still returns as queued after it left the queue', async () => {
    const promoteMock = jest.fn().mockResolvedValue(false);
    const workflowExecutionRepository = {
      // Bounds the drain when the stale run is not looked past.
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn(
        async (_key: string, _spaceId: string, excludedIds: string[] = []) =>
          excludedIds.includes('exec-stale') ? null : 'exec-stale'
      ),
      tryCasPromoteQueuedWorkflowExecutionToPending: promoteMock,
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-stale',
        spaceId: 'default',
        status: ExecutionStatus.SKIPPED,
      }),
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({ ...baseParams, workflowExecutionRepository });

    expect(promoteMock).toHaveBeenCalledTimes(1);
  });

  it('defaults missing triggeredBy to manual when promoting', async () => {
    const countMock = jest.fn().mockResolvedValueOnce(0).mockResolvedValue(1);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: countMock,
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: undefined,
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).toHaveBeenCalledWith({
      executionId: 'exec-queued-1',
      triggeredBy: 'manual',
    });
  });

  it('marks failed when runSoon fails permanently (task not found) and continues draining', async () => {
    jest.useFakeTimers();
    promoteQueuedRunTask.mockImplementation(async ({ executionId }: { executionId: string }) => {
      if (executionId === 'exec-missing') {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'task',
          'workflow:exec-missing:manual'
        );
      }
    });

    const countMock = jest
      .fn()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const oldestMock = jest
      .fn()
      .mockResolvedValueOnce('exec-missing')
      .mockResolvedValueOnce('exec-valid')
      .mockResolvedValue(null);
    const updateMock = jest.fn().mockResolvedValue(undefined);
    const getByIdMock = jest.fn().mockImplementation((id: string) =>
      Promise.resolve({
        id,
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      })
    );

    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: countMock,
      getOldestQueuedExecutionIdByConcurrencyGroup: oldestMock,
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: getByIdMock,
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    const drainPromise = drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
      concurrencySettings: { key: 'g1', strategy: 'queue', max: 2 },
    });

    // 3 delays between 4 not-found attempts for the missing task
    await jest.advanceTimersByTimeAsync(750);
    await drainPromise;

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'exec-missing',
        status: ExecutionStatus.FAILED,
        error: {
          type: 'QueuePromoteRunSoonError',
          message: 'Failed to start queued workflow execution due to an unrecoverable error.',
        },
        finishedAt: expect.any(String),
      }),
      { refresh: 'wait_for' }
    );
    expect(promoteQueuedRunTask).toHaveBeenCalledWith({
      executionId: 'exec-valid',
      triggeredBy: 'manual',
    });
    expect(updateMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: 'exec-valid' }),
      expect.anything()
    );
    expect(updateMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.QUEUED }),
      expect.anything()
    );
    jest.useRealTimers();
  });

  it('reverts to queued on recoverable runSoon failures', async () => {
    jest.useFakeTimers();
    promoteQueuedRunTask.mockRejectedValue(
      SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('ES unavailable'))
    );

    const updateMock = jest.fn().mockResolvedValue(undefined);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: jest.fn().mockResolvedValue(0),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    const drainPromise = drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    await jest.advanceTimersByTimeAsync(750);
    await drainPromise;

    expect(updateMock).toHaveBeenCalledWith(
      { id: 'exec-queued-1', status: ExecutionStatus.QUEUED },
      { refresh: 'wait_for' }
    );
    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(4);
    jest.useRealTimers();
  });

  it('marks failed on unknown runSoon errors', async () => {
    jest.useFakeTimers();
    promoteQueuedRunTask.mockRejectedValue(new Error('unexpected boom'));

    const updateMock = jest.fn().mockResolvedValue(undefined);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    const drainPromise = drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    await jest.advanceTimersByTimeAsync(750);
    await drainPromise;

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(4);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'exec-queued-1',
        status: ExecutionStatus.FAILED,
        error: {
          type: 'QueuePromoteRunSoonError',
          message: 'Failed to start queued workflow execution due to an unrecoverable error.',
        },
      }),
      { refresh: 'wait_for' }
    );
    jest.useRealTimers();
  });

  it('leaves pending when runSoon reports the task is already running', async () => {
    promoteQueuedRunTask.mockRejectedValue(
      new TaskAlreadyRunningError('workflow:exec-queued-1:manual')
    );

    const updateMock = jest.fn().mockResolvedValue(undefined);
    const workflowExecutionRepository = {
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-queued-1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-queued-1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      }),
      updateWorkflowExecution: updateMock,
    } as unknown as WorkflowExecutionRepository;

    await drainConcurrencyQueueSlots({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(1);
    expect(updateMock).not.toHaveBeenCalled();
  });
});

describe('maybeDrainConcurrencyQueueBeforeEnqueue', () => {
  it.each([
    { status: ExecutionStatus.PENDING, searches: 1 },
    { status: ExecutionStatus.FAILED, searches: 1 },
    { status: ExecutionStatus.SKIPPED, searches: 0 },
  ])('searches the group $searches time(s) for a $status run', async ({ status, searches }) => {
    const countMock = jest.fn().mockResolvedValue(1);

    await maybeDrainConcurrencyQueueBeforeEnqueue({
      workflowExecution: {
        spaceId: 'default',
        status,
        concurrencyGroupKey: 'g1',
        workflowDefinition: {
          name: 'wf',
          enabled: true,
          version: '1',
          triggers: [],
          steps: [],
          settings: { concurrency: { key: 'g1', strategy: 'queue', max: 1 } },
        },
      },
      workflowExecutionRepository: {
        countExecutionsByConcurrencyGroupAndStatuses: countMock,
      } as unknown as WorkflowExecutionRepository,
      workflowTaskManager: {} as unknown as WorkflowTaskManager,
      logger: { debug: jest.fn(), warn: jest.fn() } as unknown as Logger,
      failureLogLabel: 'drain failed',
    });

    expect(countMock).toHaveBeenCalledTimes(searches);
  });
});

describe('maybeDrainConcurrencyQueueAfterTerminal', () => {
  const promoteQueuedRunTask = jest.fn().mockResolvedValue(undefined);
  const workflowTaskManager = {
    promoteQueuedRunTask,
  } as unknown as WorkflowTaskManager;
  const debugMock = jest.fn();
  const baseParams = {
    workflowTaskManager,
    logger: { debug: debugMock, warn: jest.fn() } as unknown as Logger,
    workflowRunId: 'exec-finished',
    spaceId: 'default',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('drains when the execution is terminal under queue concurrency', async () => {
    const getByIdMock = jest
      .fn()
      .mockResolvedValueOnce({
        id: 'exec-finished',
        spaceId: 'default',
        status: ExecutionStatus.FAILED,
        concurrencyGroupKey: 'g1',
        workflowDefinition: {
          name: 'wf',
          enabled: true,
          version: '1',
          triggers: [],
          steps: [],
          settings: { concurrency: { key: 'g1', strategy: 'queue', max: 1 } },
        },
      })
      .mockResolvedValue({
        id: 'exec-q1',
        spaceId: 'default',
        triggeredBy: 'manual',
        status: ExecutionStatus.PENDING,
      });
    const workflowExecutionRepository = {
      getWorkflowExecutionById: getByIdMock,
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockResolvedValueOnce(0)
        .mockResolvedValue(1),
      getOldestQueuedExecutionIdByConcurrencyGroup: jest.fn().mockResolvedValue('exec-q1'),
      tryCasPromoteQueuedWorkflowExecutionToPending: jest.fn().mockResolvedValue(true),
      updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
    } as unknown as WorkflowExecutionRepository;

    await maybeDrainConcurrencyQueueAfterTerminal({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).toHaveBeenCalledTimes(1);
    expect(debugMock).toHaveBeenCalledWith(
      'Promoted queued execution exec-q1 to pending and runSoon queued workflow:run (group g1)'
    );
  });

  it('does not drain when the execution is not terminal', async () => {
    const workflowExecutionRepository = {
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-finished',
        status: ExecutionStatus.QUEUED,
        concurrencyGroupKey: 'g1',
        workflowDefinition: {
          settings: { concurrency: { key: 'g1', strategy: 'queue', max: 1 } },
        },
      }),
    } as unknown as WorkflowExecutionRepository;

    await maybeDrainConcurrencyQueueAfterTerminal({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).not.toHaveBeenCalled();
    expect(debugMock).not.toHaveBeenCalled();
  });

  it('does not drain when concurrency strategy is not queue', async () => {
    const workflowExecutionRepository = {
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-finished',
        status: ExecutionStatus.FAILED,
        concurrencyGroupKey: 'g1',
        workflowDefinition: {
          settings: { concurrency: { key: 'g1', strategy: 'drop', max: 1 } },
        },
      }),
    } as unknown as WorkflowExecutionRepository;

    await maybeDrainConcurrencyQueueAfterTerminal({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(promoteQueuedRunTask).not.toHaveBeenCalled();
  });

  it('logs debug and swallows drain errors', async () => {
    const workflowExecutionRepository = {
      getWorkflowExecutionById: jest.fn().mockResolvedValue({
        id: 'exec-finished',
        status: ExecutionStatus.FAILED,
        concurrencyGroupKey: 'g1',
        workflowDefinition: {
          settings: { concurrency: { key: 'g1', strategy: 'queue', max: 1 } },
        },
      }),
      countExecutionsByConcurrencyGroupAndStatuses: jest
        .fn()
        .mockRejectedValue(new Error('ES unavailable')),
    } as unknown as WorkflowExecutionRepository;

    await maybeDrainConcurrencyQueueAfterTerminal({
      ...baseParams,
      workflowExecutionRepository,
    });

    expect(debugMock).toHaveBeenCalledWith(
      'maybeDrainConcurrencyQueueAfterTerminal: drain failed for execution exec-finished: ES unavailable'
    );
  });
});

describe('requestConcurrencyQueueDrain', () => {
  const debugMock = jest.fn();
  let lockHeldElsewhere: boolean;
  let lockAcquisitions: number;
  const lock: ConcurrencyGroupLock = {
    async withLock(_lockId, callback) {
      if (lockHeldElsewhere) {
        throw new LockAcquisitionError('held');
      }
      lockAcquisitions += 1;
      return callback();
    },
  };

  /** Each drain pass reads the slot count once, since the group's only slot stays taken. */
  const createParams = (countExecutionsByConcurrencyGroupAndStatuses: jest.Mock) => ({
    workflowExecutionRepository: {
      countExecutionsByConcurrencyGroupAndStatuses,
    } as unknown as WorkflowExecutionRepository,
    workflowTaskManager: { promoteQueuedRunTask: jest.fn() } as unknown as WorkflowTaskManager,
    logger: { debug: debugMock, warn: jest.fn() } as unknown as Logger,
    spaceId: 'default',
    concurrencyGroupKey: 'g1',
    concurrencySettings: { key: 'g1', strategy: 'queue' as const, max: 1 },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    lockHeldElsewhere = false;
    lockAcquisitions = 0;
    setConcurrencyGroupLock(lock);
  });

  afterEach(() => {
    setConcurrencyGroupLock(undefined);
    jest.useRealTimers();
  });

  it('shares one pass between requests made before it takes the group lock', async () => {
    jest.useFakeTimers();
    lockHeldElsewhere = true;
    const countMock = jest.fn().mockResolvedValue(1);

    const first = requestConcurrencyQueueDrain(createParams(countMock));
    const second = requestConcurrencyQueueDrain(createParams(countMock));
    await jest.advanceTimersByTimeAsync(1_000);
    const third = requestConcurrencyQueueDrain(createParams(countMock));
    expect(countMock).not.toHaveBeenCalled();

    lockHeldElsewhere = false;
    await jest.advanceTimersByTimeAsync(200);
    await Promise.all([first, second, third]);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(lockAcquisitions).toBe(1);
    expect(countMock).toHaveBeenCalledTimes(1);
  });

  it('makes one more pass for requests made after it took the group lock', async () => {
    let finishFirstPass: () => void = () => undefined;
    let firstPassStarted: () => void = () => undefined;
    const firstPassReading = new Promise<void>((resolve) => {
      firstPassStarted = resolve;
    });
    const countMock = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<number>((resolve) => {
            firstPassStarted();
            finishFirstPass = () => resolve(1);
          })
      )
      .mockResolvedValue(1);

    const settled = requestConcurrencyQueueDrain(createParams(countMock));
    await firstPassReading;
    void requestConcurrencyQueueDrain(createParams(countMock));
    void requestConcurrencyQueueDrain(createParams(countMock));
    finishFirstPass();
    await settled;

    expect(lockAcquisitions).toBe(2);
    expect(countMock).toHaveBeenCalledTimes(2);
  });

  it('logs a failed drain and starts a new drain on the next request', async () => {
    const countMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('ES unavailable'))
      .mockResolvedValue(1);

    await expect(requestConcurrencyQueueDrain(createParams(countMock))).resolves.toBeUndefined();
    expect(debugMock).toHaveBeenCalledWith(
      'Background concurrency queue drain failed for group g1: ES unavailable'
    );

    await requestConcurrencyQueueDrain(createParams(countMock));
    expect(countMock).toHaveBeenCalledTimes(2);
  });

  it('retries a pass that cannot take the group lock only for requests made during it', async () => {
    jest.useFakeTimers();
    lockHeldElsewhere = true;
    let settled = false;

    void requestConcurrencyQueueDrain(createParams(jest.fn())).then(() => {
      settled = true;
    });
    void requestConcurrencyQueueDrain(createParams(jest.fn()));
    await jest.advanceTimersByTimeAsync(181_000);

    expect(debugMock).toHaveBeenCalledTimes(2);
    expect(settled).toBe(true);
  });

  it('takes the group lock itself when requested by the lock holder', async () => {
    const heldLockIds = new Set<string>();
    const exclusiveLock: ConcurrencyGroupLock = {
      async withLock(lockId, callback) {
        if (heldLockIds.has(lockId)) {
          throw new LockAcquisitionError('held');
        }
        heldLockIds.add(lockId);
        lockAcquisitions += 1;
        try {
          return await callback();
        } finally {
          heldLockIds.delete(lockId);
        }
      },
    };
    setConcurrencyGroupLock(exclusiveLock);
    const countMock = jest.fn().mockResolvedValue(1);

    let settled: Promise<void> = Promise.resolve();
    await withConcurrencyGroupLock(exclusiveLock, 'default', 'g1', async () => {
      settled = requestConcurrencyQueueDrain(createParams(countMock));
      await new Promise((resolve) => setImmediate(resolve));
      expect(countMock).not.toHaveBeenCalled();
    });
    await settled;

    expect(lockAcquisitions).toBe(2);
    expect(countMock).toHaveBeenCalledTimes(1);
  });
});

describe('drainQueuedConcurrencyGroups', () => {
  it('logs when it cannot find the queued concurrency groups', async () => {
    const workflowExecutionRepository = {
      getQueuedConcurrencyGroups: jest.fn().mockRejectedValue(new Error('ES unavailable')),
    } as unknown as WorkflowExecutionRepository;
    const logger = { warn: jest.fn() } as unknown as Logger;

    await drainQueuedConcurrencyGroups({
      workflowExecutionRepository,
      workflowTaskManager: {} as WorkflowTaskManager,
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to drain concurrency groups with queued executions: ES unavailable'
    );
  });
});
