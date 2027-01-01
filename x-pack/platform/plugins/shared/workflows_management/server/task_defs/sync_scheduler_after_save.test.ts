/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { computeDefinitionBinding } from '@kbn/workflows/server';

import { syncSchedulerAfterSave } from './sync_scheduler_after_save';
import { ConcurrentScheduleUpdateError } from '../tasks/concurrent_schedule_update_error';
import { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

const logger = loggerMock.create();

const mockTaskScheduler = {
  unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
  updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
} as unknown as WorkflowTaskScheduler;

const baseWorkflow: EsWorkflow = {
  id: 'wf-1',
  name: 'Test',
  description: '',
  enabled: true,
  tags: [],
  yaml: 'name: Test',
  definition: {
    triggers: [{ type: 'scheduled', schedule: { interval: '5m' } }],
  } as any,
  createdBy: 'user1',
  lastUpdatedBy: 'user1',
  valid: true,
  deleted_at: null,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
  lastUpdatedAt: new Date('2024-01-01T00:00:00.000Z'),
};

const mockRequest = {} as any;

const makeGetWorkflow = (workflow: EsWorkflow | null) => jest.fn().mockResolvedValue(workflow);

describe('syncSchedulerAfterSave', () => {
  beforeEach(() => jest.clearAllMocks());

  it('re-reads the workflow from storage via getWorkflow', async () => {
    const getWorkflow = makeGetWorkflow(baseWorkflow);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(getWorkflow).toHaveBeenCalledWith('wf-1', 'default');
  });

  it('logs a warning and returns when the workflow disappears after save', async () => {
    const getWorkflow = makeGetWorkflow(null);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not found after save'));
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('leaves the scheduler to a newer save when the stored yaml is no longer the saved one', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: 'name: Older save',
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('schedules the stored workflow when it still has the saved yaml', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
      baseWorkflow,
      'default',
      mockRequest,
      { isStillCurrent: expect.any(Function) }
    );
  });

  describe('when another save created the task first', () => {
    const conflict = () => new ConcurrentScheduleUpdateError('wf-1');

    it('replaces the task again when this save is still the latest', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(conflict());
      const getWorkflow = makeGetWorkflow(baseWorkflow);

      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: baseWorkflow.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: mockTaskScheduler,
        logger,
      });

      expect(getWorkflow).toHaveBeenCalledTimes(2);
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(2);
    });

    it('leaves the schedule to the newer save when the stored yaml has changed', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(conflict());
      const getWorkflow = jest
        .fn()
        .mockResolvedValueOnce(baseWorkflow)
        .mockResolvedValueOnce({ ...baseWorkflow, yaml: 'name: Newer save' });

      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: baseWorkflow.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: mockTaskScheduler,
        logger,
      });

      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
    });

    it('tries again only once', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock)
        .mockRejectedValueOnce(conflict())
        .mockRejectedValueOnce(conflict());

      await expect(
        syncSchedulerAfterSave({
          workflowId: 'wf-1',
          spaceId: 'default',
          savedYaml: baseWorkflow.yaml,
          request: mockRequest,
          getWorkflow: makeGetWorkflow(baseWorkflow),
          taskScheduler: mockTaskScheduler,
          logger,
        })
      ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(2);
    });

    it('reports any other error without trying again', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(
        new Error('task manager down')
      );

      await expect(
        syncSchedulerAfterSave({
          workflowId: 'wf-1',
          spaceId: 'default',
          savedYaml: baseWorkflow.yaml,
          request: mockRequest,
          getWorkflow: makeGetWorkflow(baseWorkflow),
          taskScheduler: mockTaskScheduler,
          logger,
        })
      ).rejects.toThrow('task manager down');
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
    });
  });

  it('unschedules when workflow has no definition', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, definition: undefined }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', {
      isStillCurrent: expect.any(Function),
    });
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('unschedules when workflow is invalid', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, valid: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', {
      isStillCurrent: expect.any(Function),
    });
  });

  it('unschedules when workflow is disabled', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', {
      isStillCurrent: expect.any(Function),
    });
  });

  it('unschedules when workflow has no scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({
        ...baseWorkflow,
        definition: { triggers: [{ type: 'manual' }] } as any,
      }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', {
      isStillCurrent: expect.any(Function),
    });
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('updates tasks with the persisted workflow when schedulable', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
      baseWorkflow,
      'default',
      mockRequest,
      { isStillCurrent: expect.any(Function) }
    );
  });

  it('does not schedule an enabled global workflow with scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: '*',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping scheduled triggers for global workflow wf-1: scheduling global workflows is not supported yet (elastic/security-team#17380)'
    );
  });

  it('still unschedules a disabled global workflow', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: '*',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', {
      isStillCurrent: expect.any(Function),
    });
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  describe('concurrent saves with real WorkflowTaskScheduler (elastic/security-team#21614)', () => {
    const taskId = 'workflow:wf-1:scheduled';

    const makeScheduledWorkflow = (yaml: string, overrides?: Partial<EsWorkflow>): EsWorkflow => ({
      ...baseWorkflow,
      yaml,
      definition: {
        name: 'Test',
        enabled: true,
        version: '1',
        triggers: [{ type: 'scheduled', with: { every: '5m' } }],
        steps: [],
      },
      ...overrides,
    });

    const createDeferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };

    const createInMemoryTaskManager = (hooks?: {
      onGet?: (id: string, callNumber: number) => Promise<void> | void;
      onRemoveIfExists?: (id: string, callNumber: number) => Promise<void> | void;
      onSchedule?: (task: ConcreteTaskInstance, callNumber: number) => Promise<void> | void;
    }) => {
      const tasks = new Map<string, ConcreteTaskInstance>();
      let versionCounter = 0;
      let getCalls = 0;
      let removeCalls = 0;
      let scheduleCalls = 0;

      const taskManager = {
        get: jest.fn(async (id: string) => {
          getCalls += 1;
          await hooks?.onGet?.(id, getCalls);
          const existing = tasks.get(id);
          if (!existing) {
            throw SavedObjectsErrorHelpers.createGenericNotFoundError('task', id);
          }
          return existing;
        }),
        removeIfExists: jest.fn(async (id: string, options?: { version?: string }) => {
          removeCalls += 1;
          await hooks?.onRemoveIfExists?.(id, removeCalls);
          const existing = tasks.get(id);
          if (!existing) {
            return;
          }
          if (options?.version !== undefined && existing.version !== options.version) {
            throw SavedObjectsErrorHelpers.createConflictError('task', id);
          }
          tasks.delete(id);
        }),
        schedule: jest.fn(async (taskInstance: ConcreteTaskInstance) => {
          scheduleCalls += 1;
          await hooks?.onSchedule?.(taskInstance, scheduleCalls);
          if (tasks.has(taskInstance.id)) {
            throw SavedObjectsErrorHelpers.createConflictError('task', taskInstance.id);
          }
          versionCounter += 1;
          const created = {
            ...taskInstance,
            version: `v${versionCounter}`,
            scheduledAt: taskInstance.scheduledAt ?? new Date('2030-01-01T00:00:00.000Z'),
          } as ConcreteTaskInstance;
          tasks.set(taskInstance.id, created);
          return created;
        }),
      } as unknown as TaskManagerStartContract;

      return { tasks, taskManager };
    };

    it('keeps Save B task when an existing task is present and Save A pauses before removeIfExists', async () => {
      const workflowInitial = makeScheduledWorkflow('name: Initial');
      const workflowA = makeScheduledWorkflow('name: Version A');
      const workflowB = makeScheduledWorkflow('name: Version B');
      let storedWorkflow: EsWorkflow = workflowInitial;
      const getWorkflow = jest.fn(async () => storedWorkflow);

      const saveAReachedRemove = createDeferred();
      const releaseSaveA = createDeferred();
      let pauseNextRemove = false;

      const { tasks, taskManager } = createInMemoryTaskManager({
        onRemoveIfExists: async () => {
          if (pauseNextRemove) {
            pauseNextRemove = false;
            saveAReachedRemove.resolve();
            await releaseSaveA.promise;
          }
        },
      });
      const realScheduler = new WorkflowTaskScheduler(logger, taskManager);

      // Seed an existing scheduled task (T0) before concurrent updates arrive.
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowInitial.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      // 1. Save A commits workflowA and pauses right before removeIfExists.
      storedWorkflow = workflowA;
      pauseNextRemove = true;
      const saveAPromise = syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowA.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });
      await saveAReachedRemove.promise;

      // 2. Save B commits workflowB and finishes scheduling.
      storedWorkflow = workflowB;
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowB.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      // 3. Save A resumes and must not delete Save B's task or overwrite it with Version A.
      releaseSaveA.resolve();
      await saveAPromise;

      expect(tasks.get(taskId)?.params?.definitionHash).toBe(computeDefinitionBinding(workflowB));
    });

    it('keeps Save B task when no prior task existed and Save A pauses before scheduling', async () => {
      const workflowA = makeScheduledWorkflow('name: Version A');
      const workflowB = makeScheduledWorkflow('name: Version B');
      let storedWorkflow: EsWorkflow = workflowA;
      const getWorkflow = jest.fn(async () => storedWorkflow);

      const saveAReachedSchedule = createDeferred();
      const releaseSaveA = createDeferred();
      let pauseFirstRemoveOrSchedule = true;

      const { tasks, taskManager } = createInMemoryTaskManager({
        onRemoveIfExists: async () => {
          if (pauseFirstRemoveOrSchedule) {
            pauseFirstRemoveOrSchedule = false;
            saveAReachedSchedule.resolve();
            await releaseSaveA.promise;
          }
        },
        onSchedule: async () => {
          if (pauseFirstRemoveOrSchedule) {
            pauseFirstRemoveOrSchedule = false;
            saveAReachedSchedule.resolve();
            await releaseSaveA.promise;
          }
        },
      });
      const realScheduler = new WorkflowTaskScheduler(logger, taskManager);

      const saveAPromise = syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowA.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });
      await saveAReachedSchedule.promise;

      storedWorkflow = workflowB;
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowB.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      releaseSaveA.resolve();
      await saveAPromise;

      expect(tasks.get(taskId)?.params?.definitionHash).toBe(computeDefinitionBinding(workflowB));
    });

    it('keeps Save B task when Save A pauses after reading workflowA and before reading existingTask', async () => {
      const workflowA = makeScheduledWorkflow('name: Version A');
      const workflowB = makeScheduledWorkflow('name: Version B');
      let storedWorkflow: EsWorkflow = workflowA;
      const getWorkflow = jest.fn(async () => storedWorkflow);

      const saveAReachedGet = createDeferred();
      const releaseSaveA = createDeferred();

      const { tasks, taskManager } = createInMemoryTaskManager({
        onGet: async (_id, callNumber) => {
          if (callNumber === 1) {
            saveAReachedGet.resolve();
            await releaseSaveA.promise;
          }
        },
      });
      const realScheduler = new WorkflowTaskScheduler(logger, taskManager);

      const saveAPromise = syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowA.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });
      await saveAReachedGet.promise;

      storedWorkflow = workflowB;
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowB.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      releaseSaveA.resolve();
      await saveAPromise;

      expect(tasks.get(taskId)?.params?.definitionHash).toBe(computeDefinitionBinding(workflowB));
    });

    it('does not leave a resurrected task when Save B disables the workflow while Save A pauses before schedule', async () => {
      const workflowA = makeScheduledWorkflow('name: Version A');
      const workflowB = makeScheduledWorkflow('name: Disabled B', { enabled: false });
      let storedWorkflow: EsWorkflow = workflowA;
      const getWorkflow = jest.fn(async () => storedWorkflow);

      const saveAReachedSchedule = createDeferred();
      const releaseSaveA = createDeferred();

      const { tasks, taskManager } = createInMemoryTaskManager({
        onSchedule: async (_task, callNumber) => {
          if (callNumber === 1) {
            saveAReachedSchedule.resolve();
            await releaseSaveA.promise;
          }
        },
      });
      const realScheduler = new WorkflowTaskScheduler(logger, taskManager);

      const saveAPromise = syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowA.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });
      await saveAReachedSchedule.promise;

      storedWorkflow = workflowB;
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowB.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      releaseSaveA.resolve();
      await saveAPromise;

      expect(tasks.get(taskId)).toBeUndefined();
    });

    it('does not delete Save B task when Save A disables the workflow and pauses before unscheduling', async () => {
      const workflowInitial = makeScheduledWorkflow('name: Initial');
      const workflowA = makeScheduledWorkflow('name: Disabled A', { enabled: false });
      const workflowB = makeScheduledWorkflow('name: Enabled B', { enabled: true });
      let storedWorkflow: EsWorkflow = workflowInitial;
      const getWorkflow = jest.fn(async () => storedWorkflow);

      const saveAReachedRemove = createDeferred();
      const releaseSaveA = createDeferred();
      let pauseNextRemove = false;

      const { tasks, taskManager } = createInMemoryTaskManager({
        onRemoveIfExists: async () => {
          if (pauseNextRemove) {
            pauseNextRemove = false;
            saveAReachedRemove.resolve();
            await releaseSaveA.promise;
          }
        },
      });
      const realScheduler = new WorkflowTaskScheduler(logger, taskManager);

      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowInitial.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      storedWorkflow = workflowA;
      pauseNextRemove = true;
      const saveAPromise = syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowA.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });
      await saveAReachedRemove.promise;

      storedWorkflow = workflowB;
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: workflowB.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: realScheduler,
        logger,
      });

      releaseSaveA.resolve();
      await saveAPromise;

      expect(tasks.get(taskId)?.params?.definitionHash).toBe(computeDefinitionBinding(workflowB));
    });
  });
});
