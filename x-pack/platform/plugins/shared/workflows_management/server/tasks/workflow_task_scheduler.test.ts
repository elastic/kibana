/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { computeDefinitionHash } from '@kbn/workflows/server';
import { ConcurrentScheduleUpdateError } from './concurrent_schedule_update_error';
import { WorkflowTaskScheduler } from './workflow_task_scheduler';

type FetchReturn = Awaited<ReturnType<TaskManagerStartContract['fetch']>>;

const makeTaskInstance = (
  id: string,
  overrides: Partial<ConcreteTaskInstance> = {}
): ConcreteTaskInstance =>
  ({
    id,
    scheduledAt: new Date('2030-01-01T00:00:00.000Z'),
    ...overrides,
  }) as unknown as ConcreteTaskInstance;

const makeFetchResult = (ids: string[]): FetchReturn =>
  ({ docs: ids.map((id) => ({ id })), versionMap: new Map() }) as unknown as FetchReturn;

const makeBulkRemoveStatus = (
  workflowId: string,
  success: boolean,
  statusCode?: number,
  message?: string
) => ({
  id: `workflow:${workflowId}:scheduled`,
  type: 'task',
  success,
  ...(success || statusCode === undefined
    ? {}
    : { error: { statusCode, message: message ?? '' } as unknown as SavedObjectError }),
});

const mockLogger: Logger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  fatal: jest.fn(),
  trace: jest.fn(),
  isLevelEnabled: jest.fn(),
  get: jest.fn(),
} as any;

const makeMockTaskManager = (
  overrides?: Partial<TaskManagerStartContract>
): jest.Mocked<TaskManagerStartContract> =>
  ({
    schedule: jest.fn().mockResolvedValue(makeTaskInstance('test-task-id')),
    get: jest.fn().mockResolvedValue(makeTaskInstance('test-task-id')),
    fetch: jest.fn().mockResolvedValue(makeFetchResult([])),
    bulkRemove: jest.fn().mockResolvedValue({ statuses: [] }),
    removeIfExists: jest.fn().mockResolvedValue(undefined),
    bulkUpdateParams: jest.fn().mockResolvedValue({ updated: [], errors: [] }),
    bulkUpdateSchedules: jest.fn().mockResolvedValue({ tasks: [], errors: [] }),
    ...overrides,
  }) as any;

const mockRequest = {} as KibanaRequest;

const makeWorkflow = (overrides?: Partial<EsWorkflow>): EsWorkflow => ({
  id: 'test-workflow',
  name: 'Test Workflow',
  enabled: true,
  tags: [],
  definition: {
    triggers: [{ type: 'scheduled', with: { every: '30s' } }],
    steps: [],
    name: 'Test Workflow',
    enabled: false,
    version: '1',
  },
  yaml: 'name: Test Workflow',
  createdBy: 'test-user',
  lastUpdatedBy: 'test-user',
  valid: true,
  deleted_at: null,
  createdAt: new Date(),
  lastUpdatedAt: new Date(),
  ...overrides,
});

describe('WorkflowTaskScheduler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('scheduleWorkflowTasks', () => {
    it('schedules a task for each scheduled trigger and returns task IDs', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual(['test-task-id']);
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'workflow:test-workflow:scheduled',
          taskType: 'workflow:scheduled',
          params: {
            workflowId: 'test-workflow',
            spaceId: 'default',
            triggerType: 'scheduled',
            definitionHash: computeDefinitionHash('name: Test Workflow'),
          },
        }),
        { request: mockRequest }
      );
    });

    it('returns empty array when workflow has no scheduled triggers', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [{ type: 'manual' }],
            steps: [],
            name: 'Manual',
            enabled: true,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(result).toEqual([]);
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    it('returns empty array when definition has no triggers', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({ definition: undefined }),
        'default',
        mockRequest
      );

      expect(result).toEqual([]);
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    it('schedules multiple triggers and returns all task IDs', async () => {
      const mockTm = makeMockTaskManager();
      let callCount = 0;
      mockTm.schedule.mockImplementation(async () => {
        callCount++;
        return makeTaskInstance(`task-${callCount}`);
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [
              { type: 'scheduled', with: { every: '5m' } },
              { type: 'scheduled', with: { every: '1h' } },
            ],
            steps: [],
            name: 'Multi-trigger',
            enabled: true,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(result).toEqual(['task-1', 'task-2']);
      expect(mockTm.schedule).toHaveBeenCalledTimes(2);
    });

    it('propagates error from first failing trigger and stops scheduling', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.schedule
        .mockResolvedValueOnce(makeTaskInstance('task-1'))
        .mockRejectedValueOnce(new Error('connection refused'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(
          makeWorkflow({
            definition: {
              triggers: [
                { type: 'scheduled', with: { every: '5m' } },
                { type: 'scheduled', with: { every: '1h' } },
              ],
              steps: [],
              name: 'Fail',
              enabled: true,
              version: '1',
            },
          }),
          'default',
          mockRequest
        )
      ).rejects.toThrow('connection refused');

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to schedule workflow task')
      );
    });
  });

  describe('scheduleWorkflowTask — tied to the saved yaml', () => {
    const taskId = 'workflow:test-workflow:scheduled';
    const withStatus = (message: string, statusCode: number) =>
      Object.assign(new Error(message), { statusCode });

    it('creates the task with the hash of the saved yaml, from the request', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.scheduleWorkflowTasks(
        makeWorkflow({ yaml: 'name: Saved' }),
        'default',
        mockRequest
      );

      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ definitionHash: computeDefinitionHash('name: Saved') }),
        }),
        { request: mockRequest }
      );
    });

    it('recreates an existing task instead of updating it in place, keeping its cadence', async () => {
      const scheduledAt = new Date('2030-01-01T00:00:00.000Z');
      const mockTm = makeMockTaskManager();
      mockTm.get.mockResolvedValueOnce(makeTaskInstance(taskId, { scheduledAt }));
      mockTm.schedule.mockResolvedValueOnce(makeTaskInstance(taskId));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      const result = await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(result).toEqual([taskId]);
      expect(mockTm.removeIfExists).toHaveBeenCalledWith(taskId);
      expect(mockTm.removeIfExists.mock.invocationCallOrder[0]).toBeLessThan(
        mockTm.schedule.mock.invocationCallOrder[0]
      );
      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: taskId,
          schedule: expect.objectContaining({ interval: '30s' }),
          scheduledAt,
          runAt: new Date('2030-01-01T00:00:30.000Z'),
        }),
        { request: mockRequest }
      );
      expect(mockTm.bulkUpdateSchedules).not.toHaveBeenCalled();
    });

    it('creates the task from scratch when none exists', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.get.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', taskId)
      );
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(mockTm.schedule).toHaveBeenCalledWith(
        expect.not.objectContaining({ scheduledAt: expect.anything() }),
        { request: mockRequest }
      );
    });

    it('leaves the task alone when reading the existing one fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.get.mockRejectedValueOnce(withStatus('Server error', 500));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Server error');
      expect(mockTm.removeIfExists).not.toHaveBeenCalled();
      expect(mockTm.schedule).not.toHaveBeenCalled();
    });

    describe('a conflict on create', () => {
      const notFound = () => SavedObjectsErrorHelpers.createGenericNotFoundError('task', taskId);
      const conflict = () => SavedObjectsErrorHelpers.createConflictError('task', taskId);

      it('keeps the task another save created for the same yaml', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockRejectedValueOnce(notFound()).mockResolvedValueOnce(
          makeTaskInstance(taskId, {
            params: { definitionHash: computeDefinitionHash('name: Test Workflow') },
          })
        );
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        const result = await scheduler.scheduleWorkflowTasks(
          makeWorkflow(),
          'default',
          mockRequest
        );

        expect(result).toEqual([taskId]);
        expect(mockLogger.debug).toHaveBeenCalledWith(
          expect.stringContaining('created by a concurrent save')
        );
      });

      it('reports a task another save created for a different yaml, without logging an error', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get
          .mockRejectedValueOnce(notFound())
          .mockResolvedValueOnce(
            makeTaskInstance(taskId, { params: { definitionHash: 'hash-of-another-yaml' } })
          );
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
        expect(mockLogger.error).not.toHaveBeenCalled();
      });

      it('reports it when the task is gone again by the time it is read', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockRejectedValue(notFound());
        mockTm.schedule.mockRejectedValueOnce(conflict());
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
        ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      });
    });

    describe('the next run of a replaced task', () => {
      const scheduledAt = new Date('2030-01-01T00:00:00.000Z');
      const runAt = new Date('2030-01-01T00:20:00.000Z');

      it('is kept when the schedule did not change, as for a save that only edits metadata', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockResolvedValueOnce(
          makeTaskInstance(taskId, { scheduledAt, runAt, schedule: { interval: '30s' } })
        );
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

        expect(mockTm.schedule).toHaveBeenCalledWith(
          expect.objectContaining({ scheduledAt, runAt }),
          { request: mockRequest }
        );
      });

      it('counts from when the task was last due when the schedule changed', async () => {
        const mockTm = makeMockTaskManager();
        mockTm.get.mockResolvedValueOnce(
          makeTaskInstance(taskId, { scheduledAt, runAt, schedule: { interval: '10m' } })
        );
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest);

        expect(mockTm.schedule).toHaveBeenCalledWith(
          expect.objectContaining({ scheduledAt, runAt: new Date('2030-01-01T00:00:30.000Z') }),
          { request: mockRequest }
        );
      });
    });

    describe('a schedule that cannot be converted', () => {
      const withInvalidSchedule = () =>
        makeWorkflow({
          definition: {
            triggers: [
              // A weekly recurrence needs `byweekday`, which the yaml schema does not enforce.
              { type: 'scheduled', with: { rrule: { freq: 'WEEKLY', interval: 1, tzid: 'UTC' } } },
            ],
            steps: [],
            name: 'Invalid schedule',
            enabled: true,
            version: '1',
          },
        });

      it('removes the task of an earlier save and reports the error', async () => {
        const mockTm = makeMockTaskManager();
        const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

        await expect(
          scheduler.scheduleWorkflowTasks(withInvalidSchedule(), 'default', mockRequest)
        ).rejects.toThrow('byweekday');

        expect(mockTm.removeIfExists).toHaveBeenCalledWith(taskId);
        expect(mockTm.schedule).not.toHaveBeenCalled();
      });
    });

    it('propagates non-409 errors from schedule', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.schedule.mockRejectedValueOnce(withStatus('Server error', 500));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.scheduleWorkflowTasks(makeWorkflow(), 'default', mockRequest)
      ).rejects.toThrow('Server error');
    });
  });

  describe('rebindWorkflowTask', () => {
    const taskId = 'workflow:test-workflow:scheduled';
    const previousHash = computeDefinitionHash('name: Previous');
    const nextHash = computeDefinitionHash('name: Next');

    const rebind = async (
      result = { updated: [], errors: [] as Array<unknown> },
      options?: { adoptUnbound?: boolean }
    ) => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkUpdateParams.mockResolvedValueOnce(result as any);
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);
      await scheduler.rebindWorkflowTask('test-workflow', 'name: Previous', 'name: Next', options);
      const [ids, paramsMapFn] = mockTm.bulkUpdateParams.mock.calls[0];
      return { ids, paramsMapFn };
    };

    it('moves a task with the hash of the previous yaml over to the next one', async () => {
      const { ids, paramsMapFn } = await rebind();

      expect(ids).toEqual([taskId]);
      expect(
        paramsMapFn({ workflowId: 'test-workflow', definitionHash: previousHash }, taskId)
      ).toEqual({ workflowId: 'test-workflow', definitionHash: nextHash });
    });

    it('leaves a task with the hash of another yaml, or with none, as it is', async () => {
      const { paramsMapFn } = await rebind();

      expect(paramsMapFn({ definitionHash: computeDefinitionHash('name: Other') }, taskId)).toBe(
        undefined
      );
      expect(paramsMapFn({ workflowId: 'test-workflow' }, taskId)).toBe(undefined);
    });

    it('also moves a task without a hash when asked to adopt unbound tasks', async () => {
      const { paramsMapFn } = await rebind(undefined, { adoptUnbound: true });

      expect(paramsMapFn({ workflowId: 'test-workflow' }, taskId)).toEqual({
        workflowId: 'test-workflow',
        definitionHash: nextHash,
      });
      expect(paramsMapFn({ definitionHash: computeDefinitionHash('name: Other') }, taskId)).toBe(
        undefined
      );
    });

    it('ignores a task that no longer exists and warns about other failures', async () => {
      await rebind({
        updated: [],
        errors: [{ id: taskId, statusCode: 404, message: 'not found' }],
      });
      expect(mockLogger.warn).not.toHaveBeenCalled();

      await rebind({ updated: [], errors: [{ id: taskId, statusCode: 500, message: 'boom' }] });
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });
  });

  describe('unscheduleWorkflowTasks', () => {
    it('removes scheduled task by id', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.unscheduleWorkflowTasks('wf-1');

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
      expect(mockTm.removeIfExists).toHaveBeenCalledWith('workflow:wf-1:scheduled');
    });

    it('logs error and re-throws when removeIfExists fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.removeIfExists.mockRejectedValueOnce(new Error('remove failed'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(scheduler.unscheduleWorkflowTasks('wf-1')).rejects.toThrow('remove failed');
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('bulkUnscheduleWorkflowTasks', () => {
    it('bulk-removes scheduled tasks by id', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [makeBulkRemoveStatus('wf-1', true), makeBulkRemoveStatus('wf-2', true)],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2']);

      expect(mockTm.fetch).not.toHaveBeenCalled();
      expect(mockTm.bulkRemove).toHaveBeenCalledWith([
        'workflow:wf-1:scheduled',
        'workflow:wf-2:scheduled',
      ]);
    });

    it('does nothing when workflowIds is empty', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks([]);

      expect(mockTm.bulkRemove).not.toHaveBeenCalled();
    });

    it('ignores 404 from bulkRemove', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [makeBulkRemoveStatus('wf-1', true), makeBulkRemoveStatus('wf-2', false, 404)],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2']);

      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('logs warnings for non-404 failures without throwing', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockResolvedValueOnce({
        statuses: [
          makeBulkRemoveStatus('wf-1', true),
          makeBulkRemoveStatus('wf-2', false, 500, 'delete failed'),
          makeBulkRemoveStatus('wf-3', false, 503, 'unavailable'),
        ],
      });
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(
        scheduler.bulkUnscheduleWorkflowTasks(['wf-1', 'wf-2', 'wf-3'])
      ).resolves.toBeUndefined();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to unschedule tasks for deleted workflow wf-2')
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to unschedule tasks for deleted workflow wf-3')
      );
    });

    it('logs error but does not throw when bulkRemove fails', async () => {
      const mockTm = makeMockTaskManager();
      mockTm.bulkRemove.mockRejectedValueOnce(new Error('ES unavailable'));
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await expect(scheduler.bulkUnscheduleWorkflowTasks(['wf-1'])).resolves.toBeUndefined();
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to bulk unschedule workflow tasks')
      );
    });
  });

  describe('updateWorkflowTasks', () => {
    it('replaces the scheduled tasks of the workflow', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.updateWorkflowTasks(makeWorkflow(), 'default', mockRequest);

      expect(mockTm.removeIfExists).toHaveBeenCalledTimes(1);
      expect(mockTm.schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('logging', () => {
    it('logs RRule scheduling details with readable format', async () => {
      const mockTm = makeMockTaskManager();
      const scheduler = new WorkflowTaskScheduler(mockLogger, mockTm);

      await scheduler.scheduleWorkflowTasks(
        makeWorkflow({
          definition: {
            triggers: [
              {
                type: 'scheduled',
                with: {
                  rrule: { freq: 'DAILY', interval: 1, tzid: 'UTC', byhour: [9], byminute: [0] },
                },
              },
            ],
            steps: [],
            name: 'RRule',
            enabled: false,
            version: '1',
          },
        }),
        'default',
        mockRequest
      );

      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('RRule schedule created')
      );
    });
  });
});
